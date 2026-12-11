import { expect, test } from "bun:test"

import { lintPage } from "@/lib/wiki/lint"

const good = {
  path: "life/bento",
  title: "訂便當",
  summary: "每週一組會的便當怎麼訂、怎麼拿、怎麼分。",
  body: [
    "## 流程",
    "",
    "週五前在 portal 開 Meeting 時間的訂單，週日前跟餐廳訂餐，週一中午去拿，拿到後先把老師的便當送到辦公室。",
    "收據金額要先跟店家講好，訂單上的電話留代訂者的。",
    "",
    "## 拿餐",
    "",
    "週一中午到餐廳拿餐，人多時先在群組找 1 到 2 位同學一起去。拿到後核對品項與數量，少了當場跟店家說。老師不在辦公室時，便當放在門口的桌上並傳訊息告訴老師。費用在月底統一跟記帳的同學結清，記得保留收據。",
    "",
    "```sh",
    "curl https://portal.winlab.tw/winlab",
    "```",
    "",
    "## 相關頁面",
    "",
    "- [新成員入門](/wiki/start/new-member)",
    "",
    "## 來源",
    "",
    "- 2026-12-11 照著做過一遍",
  ].join("\n"),
}

test("a page that follows the rules passes", () => {
  expect(lintPage(good)).toEqual([])
})

test("each broken rule is reported with how to fix it", () => {
  const rules = (page: Partial<typeof good>) =>
    lintPage({ ...good, ...page }).map((p) => p.rule)
  expect(rules({ path: "prplos/00-index" })).toContain("path-number")
  expect(rules({ path: "img/logo" })).toContain("path-hidden")
  expect(rules({ path: "Paper_Guide" })).toContain("path-case")
  expect(rules({ title: "0. prplOS 開發上手指南" })).toContain("title-number")
  expect(rules({ title: "Paper Guide" })).toContain("title-language")
  expect(rules({ title: "畢業流程 (2024, 內部版)" })).toContain("title-parens")
  expect(rules({ title: "Winlab 便當" })).toContain("name-case")
  expect(rules({ body: `${good.body}\n用2台 Bluefield` })).toEqual(
    expect.arrayContaining(["cjk-space", "name-case"])
  )
  expect(rules({ summary: "" })).toContain("summary")
  expect(rules({ body: good.body.replace("## 來源", "## 參考") })).toContain(
    "skeleton"
  )
})

test("code, URLs and link targets keep their own spelling", () => {
  expect(
    lintPage({
      ...good,
      body: `${good.body}\n\n\`winlab@winlab\` 與 [頁面](https://github.com/x)`,
    })
  ).toEqual([])
})
