// Times in chat, in Taipei.
export const tz = "Asia/Taipei"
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
