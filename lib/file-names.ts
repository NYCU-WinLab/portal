// Names in the lab's cloud. A name is only ever shown and offered as a
// download name; it never becomes a path. These rules keep it readable and
// safe to save on any computer.

/** Control characters, and the marks that reorder text to hide an ending. */
const HIDDEN =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/

/** The name as stored, or why it cannot be one. */
export function checkedName(raw: string): { name: string } | { error: string } {
  const name = raw.normalize("NFC").trim()
  if (!name) return { error: "要有名稱" }
  if (!name.isWellFormed() || HIDDEN.test(name))
    return { error: "名稱有看不見的字元" }
  if (/[/\\]/.test(name)) return { error: "名稱不能有斜線" }
  if (name === "." || name === "..") return { error: "不能用這個名稱" }
  if ([...name].length > 255) return { error: "名稱太長" }
  return { name }
}

/** "a.txt" for the first, then "a (2).txt", "a (3).txt". */
export function numbered(name: string, n: number) {
  if (n < 2) return name
  const dot = name.lastIndexOf(".")
  const [stem, end] =
    dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""]
  const mark = ` (${n})`
  const room = 255 - [...end].length - mark.length
  return `${[...stem].slice(0, Math.max(1, room)).join("")}${mark}${end}`
}
