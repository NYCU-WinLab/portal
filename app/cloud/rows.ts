import { bytes } from "@/lib/bytes"

import type { Row } from "./files"

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})
const taipei = (date: Date) =>
  Object.fromEntries(parts.formatToParts(date).map((p) => [p.type, p.value]))

/** Today and yesterday by name, then 12/10 15:30, then 2025/12/10. */
export function when(date: Date) {
  const now = new Date()
  const at = taipei(date)
  const isDay = (day: Date) => {
    const d = taipei(day)
    return d.year === at.year && d.month === at.month && d.day === at.day
  }
  const time = `${at.hour}:${at.minute}`
  if (isDay(now)) return `今天 ${time}`
  if (isDay(new Date(now.getTime() - 24 * 3600_000))) return `昨天 ${time}`
  const day = `${at.month}/${at.day}`
  return at.year === taipei(now).year ? `${day} ${time}` : `${at.year}/${day}`
}

/** Whole days until then, at least 1. */
export const daysUntil = (date: Date) =>
  Math.max(1, Math.ceil((date.getTime() - Date.now()) / 86_400_000))

/** An entry as its row shows it, written out here so the server and the
 * browser never disagree about what day it is. */
export const row = (entry: {
  id: string
  name: string
  kind: string
  size: number
  modified: Date
}): Row => ({
  id: entry.id,
  name: entry.name,
  kind: entry.kind === "folder" ? "folder" : "file",
  size: entry.kind === "file" ? bytes(entry.size) : undefined,
  time: when(entry.modified),
})
