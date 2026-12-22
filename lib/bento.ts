// Lab rules for lunch, shared by the pages and the actions.

import { dateLabel } from "@/lib/leave-dates"

/** A member's lunch stays at or under this, NT$; over it, their row turns red. */
export const BENTO_BUDGET = 140

/** 曾建超老師: exempt from the budget, and not someone to copy from. */
export const PROFESSOR_ID = "7b14c1a8-f142-4681-a738-b723f88803a0"

export function overBudget(userId: string, total: number) {
  return total > BENTO_BUDGET && userId !== PROFESSOR_ID
}

/** "雞腿飯（半糖、少冰）" */
export function dishLabel(line: {
  name: string
  options: { label: string }[]
}) {
  return line.options.length
    ? `${line.name}（${line.options.map((option) => option.label).join("、")}）`
    : line.name
}

/** An ISO time as the day and clock it is in Taipei (UTC+8, no DST). */
export function taipeiParts(at: string | Date) {
  const local = new Date(new Date(at).getTime() + 8 * 60 * 60 * 1000)
  const iso = local.toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}

/** The closing time a form's day and clock make, null when both are empty:
 * a time alone is today's, a day alone lasts until it ends. */
export function closeTimeOf(
  date: string,
  time: string,
  now: Date = new Date()
) {
  if (!date && !time) return null
  return `${date || taipeiParts(now).date}T${time || "23:59"}:00+08:00`
}

/** "開放點餐到 12/27 18:00"; without the time once it has passed, because
 * the order still takes lines until an admin closes it. */
export function openLabel(closesAt: Date | null, now: Date = new Date()) {
  if (!closesAt || closesAt <= now) return "開放點餐"
  const { date, time } = taipeiParts(closesAt)
  return `開放點餐到 ${dateLabel(date)} ${time}`
}
