import { spawnSync } from "node:child_process"

import { describe, expect, test } from "bun:test"
import { strToU8, zipSync } from "fflate"
import { PDFDocument, StandardFonts } from "pdf-lib"

import {
  extractText,
  normalizeText,
  textKindOf,
} from "@/lib/cloud-text/extract"
import { extractIsolated } from "@/lib/cloud-text/isolated"

const docx = (body: string) =>
  zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "word/document.xml": strToU8(
      `<?xml version="1.0"?><w:document><w:body>${body}</w:body></w:document>`
    ),
    "word/styles.xml": strToU8("<w:t>not the text</w:t>"),
  })

const pptx = (slides: string[]) =>
  zipSync(
    Object.fromEntries(
      slides.map((s, i) => [
        `ppt/slides/slide${i + 1}.xml`,
        strToU8(`<p:sld><p:txBody>${s}</p:txBody></p:sld>`),
      ])
    )
  )

const hasPrlimit = !spawnSync("prlimit", ["--version"]).error
const hasPdftotext = !spawnSync("pdftotext", ["-v"]).error

describe("textKindOf", () => {
  test("reads documents and plain text by extension, nothing else", () => {
    expect(textKindOf("週報.PDF")).toBe("pdf")
    expect(textKindOf("a.docx")).toBe("docx")
    expect(textKindOf("a.pptx")).toBe("pptx")
    expect(textKindOf("notes.md")).toBe("text")
    expect(textKindOf("a.doc")).toBeNull()
    expect(textKindOf("photo.jpg")).toBeNull()
    expect(textKindOf("README")).toBeNull()
  })
})

describe("normalizeText", () => {
  test("joins Chinese split by line breaks and keeps word spaces", () => {
    expect(normalizeText("藍鯨晨\n跑計畫 與  violet\nharbor 2 號")).toBe(
      "藍鯨晨跑計畫與 violet harbor 2 號"
    )
  })
  test("drops NUL and control characters", () => {
    expect(normalizeText("a\u0000b\u0007c")).toBe("a b c")
  })
  test("keeps full-width punctuation as written", () => {
    expect(normalizeText("你好，世界：測試")).toBe("你好，世界：測試")
  })
})

describe("extractText", () => {
  test("docx: runs of a paragraph join, tabs are spaces, entities decode", async () => {
    const found = await extractText(
      "docx",
      docx(
        `<w:p><w:r><w:t>藍鯨</w:t></w:r><w:r><w:t xml:space="preserve">晨跑計畫</w:t></w:r></w:p>` +
          `<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B &amp; C&#x4E2D;</w:t></w:r></w:p>`
      )
    )
    expect(found).toEqual({ state: "indexed", text: "藍鯨晨跑計畫 A B & C中" })
  })

  test("pptx: slides in order", async () => {
    const found = await extractText(
      "pptx",
      pptx([
        "<a:p><a:r><a:t>第一頁</a:t></a:r></a:p>",
        "<a:p><a:r><a:t>violet</a:t></a:r><a:br/><a:r><a:t>harbor</a:t></a:r></a:p>",
      ])
    )
    expect(found.text).toBe("第一頁 violet harbor")
  })

  test("plain text: UTF-8 only", async () => {
    expect(await extractText("text", strToU8("筆記 notes"))).toEqual({
      state: "indexed",
      text: "筆記 notes",
    })
    // Two Chinese characters in Big5.
    expect(
      await extractText("text", new Uint8Array([0xa4, 0xa4, 0xa4, 0xe5]))
    ).toEqual({ state: "no_text", text: "" })
  })

  test("a docx with no words has no text", async () => {
    expect(await extractText("docx", docx("<w:p></w:p>"))).toEqual({
      state: "no_text",
      text: "",
    })
  })

  test("a broken zip throws", async () => {
    expect(extractText("docx", strToU8("not a zip"))).rejects.toThrow()
  })

  test.skipIf(!hasPdftotext)("pdf through pdftotext", async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage()
    const font = await pdf.embedFont(StandardFonts.Helvetica)
    page.drawText("violet harbor protocol", { x: 50, y: 700, font })
    const found = await extractText("pdf", await pdf.save())
    expect(found).toEqual({ state: "indexed", text: "violet harbor protocol" })
  })

  test.skipIf(!hasPdftotext || !hasPrlimit)(
    "a pdftotext child over its memory limit fails",
    async () => {
      const pdf = await PDFDocument.create()
      pdf.addPage().drawText("violet", {
        x: 50,
        y: 700,
        font: await pdf.embedFont(StandardFonts.Helvetica),
      })
      expect(
        extractText("pdf", await pdf.save(), 8 * 1024 * 1024)
      ).rejects.toThrow()
    }
  )

  test.skipIf(!hasPdftotext)(
    "a pdf with no text (a scan) says so",
    async () => {
      const pdf = await PDFDocument.create()
      pdf.addPage()
      expect(await extractText("pdf", await pdf.save())).toEqual({
        state: "no_text",
        text: "",
      })
    }
  )
})

describe("extractIsolated", () => {
  test("runs the worker and returns its text", async () => {
    const found = await extractIsolated(
      "pptx",
      pptx(["<a:p><a:r><a:t>獨立行程</a:t></a:r></a:p>"])
    )
    expect(found).toEqual({ state: "indexed", text: "獨立行程" })
  })

  test("a file that is not what its name says fails, quietly", async () => {
    expect(await extractIsolated("docx", strToU8("garbage"))).toEqual({
      state: "failed",
      text: "",
    })
  })

  test("past the time limit it is killed", async () => {
    expect(await extractIsolated("text", strToU8("slow"), 1)).toEqual({
      state: "timeout",
      text: "",
    })
  })
})
