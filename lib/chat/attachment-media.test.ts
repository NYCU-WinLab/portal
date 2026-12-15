import { expect, test } from "bun:test"

import exifr from "exifr"
import sharp from "sharp"

import {
  cleanName,
  prepareAttachment,
  refusedName,
  sniffImage,
} from "@/lib/chat/attachment-media"

// A made-up photo with a GPS position and a rotation in its EXIF.
async function photoWithGps() {
  return sharp({
    create: {
      width: 60,
      height: 40,
      channels: 3,
      background: { r: 204, g: 102, b: 51 },
    },
  })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD0: { Make: "TestCam" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "24/1 47/1 12/1",
        GPSLongitudeRef: "E",
        GPSLongitude: "120/1 59/1 48/1",
      },
    })
    .toBuffer()
}

test("a photo keeps no EXIF or GPS in any stored file", async () => {
  const input = await photoWithGps()
  const before = await exifr.gps(input)
  expect(before?.latitude).toBeGreaterThan(24)

  const out = await prepareAttachment(input)
  expect(out.kind).toBe("image")
  expect(out.files.map((f) => f.name).sort()).toEqual([
    "full.jpg",
    "large.webp",
    "thumb.webp",
  ])
  for (const file of out.files) {
    expect(
      await exifr.gps(Buffer.from(file.body)).catch(() => null)
    ).toBeFalsy()
    const meta = await sharp(Buffer.from(file.body)).metadata()
    expect(meta.exif).toBeUndefined()
  }
  // Orientation 6 is applied, so the stored image is upright.
  if (out.kind === "image") expect([out.width, out.height]).toEqual([40, 60])
})

test("a type is known by the bytes, not the name", async () => {
  const text = Buffer.from("not really a picture")
  expect(sniffImage(text)).toBeNull()
  const out = await prepareAttachment(text)
  expect(out).toMatchObject({
    kind: "file",
    contentType: "application/octet-stream",
  })
  const png = await sharp({
    create: {
      width: 4,
      height: 4,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer()
  expect(sniffImage(png)).toBe("png")
  expect((await prepareAttachment(png)).contentType).toBe("image/png")
})

test("names are cleaned and Windows programs refused", () => {
  expect(cleanName("../../etc/passwd")).toBe("passwd")
  expect(cleanName("photo‮gnp.exe")).toBe("photognp.exe")
  expect(refusedName("photognp.exe")).toBe(true)
  expect(refusedName("notes.SCR")).toBe(true)
  expect(refusedName("run.sh")).toBe(false)
  expect(refusedName("exe")).toBe(false)
})
