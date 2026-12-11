import { expect, test } from "bun:test"

import {
  fixNames,
  fixSpacing,
  holdsSecret,
  lintPage,
  mapProse,
} from "@/lib/wiki/lint"
import { looseTerms } from "@/lib/wiki/pages"

const good = {
  path: "life/bento",
  category: "life",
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

test("a story page skips the document skeleton but keeps names and spacing", () => {
  const story = {
    path: "events/cindy-video-birthday",
    category: "events",
    title: "Cindy 視訊慶生",
    summary: "",
    body: "[[people/redycc|Redycc]] 要視訊幫 [[people/cindy|Cindy]] 慶生。",
  }
  expect(lintPage(story)).toEqual([])
  expect(
    lintPage({
      ...story,
      path: "people/redycc",
      category: "people",
      title: "Redycc (學姊)",
    })
  ).toEqual([])
  const rules = (page: Partial<typeof story>) =>
    lintPage({ ...story, ...page }).map((p) => p.rule)
  expect(rules({ path: "life/cindy" })).toContain("story-path")
  expect(rules({ body: "" })).toContain("empty")
  expect(rules({ body: "# 標題" })).toContain("no-h1")
  expect(rules({ title: "Winlab 編年史" })).toContain("name-case")
  expect(rules({ body: "Redycc說 Cindy 在靠邀" })).toContain("cjk-space")
})

test("code, URLs and link targets keep their own spelling", () => {
  expect(
    lintPage({
      ...good,
      body: `${good.body}\n\n\`winlab@winlab\` 與 [頁面](https://github.com/x)`,
    })
  ).toEqual([])
})

test("fixes names and spacing in prose only", () => {
  const fix = (s: string) => mapProse(s, (t) => fixSpacing(fixNames(t)))
  expect(fix("用2台Bluefield跑prplos")).toBe("用 2 台 BlueField 跑 prplOS")
  expect(fix("連 carrel.winlab.tw 與 `prplos build`")).toBe(
    "連 carrel.winlab.tw 與 `prplos build`"
  )
  expect(fix("```\nwinlab密碼\n```")).toBe("```\nwinlab密碼\n```")
})

test("marks pages that hold credentials, not ones that talk about them", () => {
  expect(holdsSecret("- Password: hunter22")).toBe(true)
  expect(holdsSecret("SONiC 預設帳密見管理者")).toBe(true)
  const keyBlock = ["-----BEGIN", "OPENSSH", "PRIVATE", "KEY-----"].join(" ")
  expect(holdsSecret(keyBlock)).toBe(true)
  expect(holdsSecret("- name: DB_PASSWORD\n  value: s3cret")).toBe(true)
  expect(holdsSecret("忘記密碼：在帳號頁重設")).toBe(false)
  expect(holdsSecret("--password=<your-password>")).toBe(false)
  expect(holdsSecret("ubuntu ALL=(ALL) NOPASSWD: ALL")).toBe(false)
  expect(holdsSecret("password: $DB_PASSWORD")).toBe(false)
})

test("a whole question breaks into pairs of characters", () => {
  expect(looseTerms(["口試要準備什麼"])).toEqual(["口試", "準備"])
  expect(looseTerms(["怎麼連進", "b09", "機房"])).toEqual([
    "連進",
    "b09",
    "機房",
  ])
})
