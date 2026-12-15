import { expect, test } from "bun:test"

import { emojiGroups } from "@/components/emoji-data"
import { normalizeEmoji } from "@/lib/chat/emoji"

test("one emoji is kept, in one spelling", () => {
  for (const e of ["👍", "❤️", "😂", "🎉", "👀", "🙏", "☺️", "©️"])
    expect(normalizeEmoji(e)).toBe(e)
  expect(normalizeEmoji("❤")).toBe("❤️")
  expect(normalizeEmoji(" 👍 ")).toBe("👍")
  expect(normalizeEmoji("👍️")).toBe("👍")
})

test("skin tones, joined emoji, flags and keycaps", () => {
  for (const e of ["👍🏽", "👨‍👩‍👧‍👦", "❤️‍🔥", "🏳️‍🌈", "🕵🏽‍♂️", "👁️‍🗨️", "🇹🇼", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "1️⃣", "🧑🏻‍❤️‍💋‍🧑🏿"])
    expect(normalizeEmoji(e)).toBe(e)
  expect(normalizeEmoji("❤‍🔥")).toBe("❤️‍🔥")
})

test("anything else is refused", () => {
  for (const e of ["", " ", "hi", "1", "#", "👍👍", "👍a", "好", "️", "🏽a"])
    expect(normalizeEmoji(e)).toBeNull()
})

test("every emoji of the picker is accepted as it is", () => {
  const all = emojiGroups.flatMap((g) =>
    g.emoji.split("\n").map((line) => line.split("|")[0])
  )
  expect(all.length).toBeGreaterThan(1800)
  expect(all.filter((e) => normalizeEmoji(e) !== e)).toEqual([])
})
