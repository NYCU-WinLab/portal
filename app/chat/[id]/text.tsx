import * as React from "react"

import { Mention } from "@/components/message-list"

const tz = "Asia/Taipei"
export const day = (at: string) =>
  new Date(at).toLocaleDateString("zh-TW", { timeZone: tz })
export const clock = (at: string) =>
  new Date(at).toLocaleTimeString("zh-TW", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
/** The time today; with the date on any other day, and the year in another. */
export const stamp = (at: string) => {
  const now = new Date().toISOString()
  if (day(at) === day(now)) return clock(at)
  const year = (d: string) =>
    new Date(d).toLocaleDateString("zh-TW", { timeZone: tz, year: "numeric" })
  return `${year(at) === year(now) ? day(at).replace(/^\d+\//, "") : day(at)} ${clock(at)}`
}
export const dayLabel = (at: string) => {
  const d = new Date(at)
  if (day(at) === day(new Date().toISOString())) return "今天"
  if (day(at) === day(new Date(Date.now() - 864e5).toISOString())) return "昨天"
  return d.toLocaleDateString("zh-TW", {
    timeZone: tz,
    month: "numeric",
    day: "numeric",
    weekday: "short",
  })
}

/** @account and @handle in a body, marked. The text keeps the handle, which
 * never changes; whoever is in the channel shows by their name here. */
export function Body({
  text,
  called = {},
}: {
  text: string
  called?: Record<string, string>
}) {
  const parts = text.split(/(@[\p{L}\p{N}_.-]+)/gu)
  return (
    <>
      {parts.map((p, i) => {
        if (!p.startsWith("@") || !(i % 2)) return p
        // A full stop or a dash after a handle belongs to the sentence.
        const handle = p.slice(1).replace(/[.-]+$/, "")
        const name = called[handle.toLowerCase()]
        return (
          <React.Fragment key={i}>
            <Mention>{name ? `@${name}` : p}</Mention>
            {name && p.slice(1 + handle.length)}
          </React.Fragment>
        )
      })}
    </>
  )
}
