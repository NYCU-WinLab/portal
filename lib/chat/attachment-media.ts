// Turns one chat upload into the files kept for it (issue 519). Never
// touches the database; actions call it.
//
// An image is known by its bytes, never by the name or the type the
// browser claims. It is decoded and encoded again, so no EXIF (GPS
// included) is ever stored: full.<ext> at its own size (HEIC becomes JPEG,
// orientation applied), large.webp for the viewer and thumb.webp for the
// timeline. Any other file is kept as it came, as "file", and is only ever
// served as a download.
import sharp from "sharp"

/** The largest file a member uploads from the browser. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
/** The largest file sent or read as base64 through MCP and the API. */
export const MAX_ATTACHMENT_MCP_BYTES = 10 * 1024 * 1024
/** Files in one message. */
export const MAX_ATTACHMENTS = 10

/** Windows programs and scripts: the usual way malware travels, and a lab
 * chat has no need to pass them around. */
const refused = new Set([
  "exe",
  "msi",
  "bat",
  "cmd",
  "com",
  "scr",
  "ps1",
  "vbs",
  "vbe",
  "lnk",
  "pif",
  "cpl",
  "hta",
  "jse",
  "wsf",
])

/** A name safe to show and to offer as a download name. */
export function cleanName(name: string) {
  const base = name
    .split(/[\\/]/)
    .pop()!
    // Control characters and the bidi marks that can disguise an extension.
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, "")
    .trim()
    .slice(0, 255)
  return base || "檔案"
}

export function refusedName(name: string) {
  const ext = name.toLowerCase().split(".").pop() ?? ""
  return name.includes(".") && refused.has(ext)
}

type ImageType = "jpeg" | "png" | "gif" | "webp" | "avif" | "heic"

/** The image format from the first bytes, or null for any other file. */
export function sniffImage(input: Uint8Array): ImageType | null {
  const at = (offset: number, text: string) =>
    Buffer.from(input.subarray(offset, offset + text.length)).toString(
      "latin1"
    ) === text
  if (input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) return "jpeg"
  if (at(0, "\x89PNG\r\n\x1a\n")) return "png"
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "gif"
  if (at(0, "RIFF") && at(8, "WEBP")) return "webp"
  if (at(4, "ftyp")) {
    const brand = Buffer.from(input.subarray(8, 12)).toString("latin1")
    if (brand === "avif" || brand === "avis") return "avif"
    if (["heic", "heix", "heim", "heis", "mif1", "msf1"].includes(brand))
      return "heic"
  }
  return null
}

export type StoredFile = { name: string; type: string; body: Uint8Array }

export type Prepared =
  | {
      kind: "image"
      contentType: string
      bytes: number
      width: number
      height: number
      files: StoredFile[]
    }
  | { kind: "file"; contentType: string; bytes: number; files: StoredFile[] }

/** The stored file a variant is read from. */
export function storedName(
  kind: "image" | "file",
  contentType: string,
  variant: "thumb" | "large" | "full"
) {
  if (kind === "file") return "file"
  if (variant !== "full") return `${variant}.webp`
  return `full.${outputs[contentType] ?? "jpg"}`
}

const outputs: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
}

/** One image at a time: 10 photos picked at once would otherwise decode
 * together, each a few hundred MB, on a machine with 2 GB. */
let queue: Promise<unknown> = Promise.resolve()

export function prepareAttachment(input: Buffer): Promise<Prepared> {
  const next = queue.then(() => prepare(input))
  queue = next.catch(() => {})
  return next
}

async function prepare(input: Buffer): Promise<Prepared> {
  const type = sniffImage(input)
  if (!type)
    return {
      kind: "file",
      contentType: "application/octet-stream",
      bytes: input.length,
      files: [
        {
          name: "file",
          type: "application/octet-stream",
          body: new Uint8Array(input),
        },
      ],
    }

  let source = input
  if (type === "heic") {
    // sharp's prebuilt libvips reads no HEVC, so HEIC goes through libheif.
    const { default: convert } = await import("heic-convert")
    source = Buffer.from(
      await convert({ buffer: input, format: "JPEG", quality: 0.92 })
    )
  }
  const animated = type === "gif" || type === "webp"
  const base = () =>
    sharp(source, { limitInputPixels: 100_000_000, animated }).rotate()

  // Encoding again drops every metadata block: sharp writes none unless
  // asked (withMetadata), so the stored image has no EXIF, XMP or GPS.
  let full: { body: Buffer; type: string }
  if (type === "png")
    full = { body: await base().png().toBuffer(), type: "image/png" }
  else if (type === "gif")
    full = { body: await base().gif().toBuffer(), type: "image/gif" }
  else if (type === "webp" || type === "avif")
    // WebP keeps transparency and animation; AVIF may carry transparency.
    full = {
      body: await base().webp({ quality: 90 }).toBuffer(),
      type: "image/webp",
    }
  else
    full = {
      body: await base().jpeg({ quality: 90, mozjpeg: true }).toBuffer(),
      type: "image/jpeg",
    }

  const still = () => sharp(source, { limitInputPixels: 100_000_000 }).rotate()
  const [thumb, large, info] = await Promise.all([
    still()
      .resize({ width: 800, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer(),
    still()
      .resize({
        width: 2048,
        height: 2048,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer(),
    still().toBuffer({ resolveWithObject: true }),
  ])
  return {
    kind: "image",
    contentType: full.type,
    bytes: full.body.length,
    width: info.info.width,
    height: info.info.height,
    files: [
      {
        name: storedName("image", full.type, "full"),
        type: full.type,
        body: new Uint8Array(full.body),
      },
      { name: "thumb.webp", type: "image/webp", body: new Uint8Array(thumb) },
      { name: "large.webp", type: "image/webp", body: new Uint8Array(large) },
    ],
  }
}
