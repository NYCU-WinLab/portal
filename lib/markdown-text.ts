// A chat message as one plain line, for a reply preview or a list: the marks
// a message renders (see Markdown's `message` mode) come off, the words stay.
// Push notifications and mail keep the text as typed; this is for screens.
const FENCE = /^ {0,3}(`{3,}|~{3,}).*$/gm
const CODE = /`+([^`\n]+?)`+/g
const STRONG = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g
const STRIKE = /~~(?=\S)(.+?)(?<=\S)~~/g
const LINK = /!?\[([^\]\n]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g
const AUTOLINK = /<((?:https?:|mailto:)[^>\s]+)>/g
const QUOTE = /^ {0,3}(?:> ?)+/gm
const ITEM = /^ *(?:[-*+]|\d{1,9}[.)])(?: \[[ xX]\])? +/gm
const TABLE_RULE = /^ *\|?(?: *:?-+:? *\|)+ *:?-*:? *$/gm
const TABLE_ROW = /^ *\|(.*?)\|? *$/gm

export function markdownText(source: string) {
  return source
    .replace(FENCE, "")
    .replace(CODE, "$1")
    .replace(STRONG, "$1")
    .replace(STRIKE, "$1")
    .replace(LINK, "$1")
    .replace(AUTOLINK, "$1")
    .replace(QUOTE, "")
    .replace(ITEM, "")
    .replace(TABLE_RULE, "")
    .replace(TABLE_ROW, (_, cells: string) =>
      cells
        .split("|")
        .map((cell) => cell.trim())
        .join(" ")
    )
    .replace(/\n{2,}/g, "\n")
    .trim()
}
