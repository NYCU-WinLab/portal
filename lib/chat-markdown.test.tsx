// What a chat message shows (issue 702): the Markdown agents write renders,
// and what a person types in a hurry stays as typed.
import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"

import { Body } from "@/app/chat/[id]/text"
import { markdownText } from "@/lib/markdown-text"

const html = (text: string, called?: Record<string, string>) =>
  renderToStaticMarkup(<Body text={text} called={called} />)

const fence = "```"

test.each([
  ["inline code", "看 `lib/chat.ts`", "<code", "lib/chat.ts"],
  ["bold", "這是 **重點**", "<strong", "重點"],
  ["a list", "- 一\n- 二", "<ul", "<li"],
  ["an ordered list", "1. 一\n2. 二", "<ol", "<li"],
  ["a code block", `${fence}json\n{"a": 1}\n${fence}`, "<pre", "&quot;a&quot;"],
  ["a quote", "> 引用", "<blockquote", "引用"],
  ["a table", "| a | b |\n| --- | --- |\n| 1 | 2 |", "<table", "<td"],
  ["a link", "https://portal.winlab.tw/chat", "<a", 'href="https://'],
])("renders %s", (_, text, tag, inner) => {
  const out = html(text)
  expect(out).toContain(tag)
  expect(out).toContain(inner)
})

test.each([
  ["one * around a word", "2*3*4 = 24", "2*3*4 = 24", "<em"],
  ["one _ around a word", "_注意_ 這個", "_注意_ 這個", "<em"],
  [
    "two underscores",
    "__init__ 與 snake_case",
    "__init__ 與 snake_case",
    "<strong",
  ],
  ["a single ~", "約 ~5 分到 ~10 分", "約 ~5 分到 ~10 分", "<del"],
  ["a tag", "按 <Enter> 送出", "按 &lt;Enter&gt; 送出", "<enter"],
  ["a leading #", "# 不是標題", "# 不是標題", "<h"],
  ["a line of --- under text", "這行\n---", "---", "<h"],
  ["a line of --- alone", "上\n\n---\n\n下", "---", "<hr"],
  ["4 leading spaces", "    縮排的文字", "縮排的文字", "<pre"],
])("keeps %s as typed", (_, text, shown, absent) => {
  const out = html(text)
  expect(out).toContain(shown)
  expect(out).not.toContain(absent)
})

test("a line break shows where it was typed", () => {
  expect(html("第一行\n第二行")).toMatch(/第一行<br\/>\s*第二行/)
})

test("a mention shows the name, never inside code or an email", () => {
  const out = html("問 @alice，`@bob` 寄 a@b.tw", { alice: "愛麗絲" })
  expect(out).toContain("@愛麗絲")
  expect(out).toContain("<code")
  expect(out).toContain("@bob</code>")
  expect(out).toContain("mailto:a@b.tw")
  expect(out.match(/font-medium text-primary/g)?.length).toBe(1)
})

test("a full stop after a handle stays text", () => {
  expect(html("謝謝 @alice.", { alice: "愛麗絲" })).toContain("@愛麗絲</span>.")
})

test.each([
  ["看 `lib/chat.ts` 的 **send**", "看 lib/chat.ts 的 send"],
  ["- 一\n- 二", "一\n二"],
  [`${fence}json\n{"a": 1}\n${fence}`, '{"a": 1}'],
  ["> 引用", "引用"],
  ["[文件](https://x.tw) 在這", "文件 在這"],
  ["| a | b |\n| --- | --- |\n| 1 | 2 |", "a b\n1 2"],
  ["2*3*4 與 __init__", "2*3*4 與 __init__"],
])("previews %j as plain text", (text, plain) => {
  expect(markdownText(text)).toBe(plain)
})
