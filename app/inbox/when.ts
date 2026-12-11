/** A post's time as the inbox shows it: the time today, else the date. */
export function when(at: Date) {
  const tz = { timeZone: "Asia/Taipei" }
  const day = (d: Date) => d.toLocaleDateString("zh-TW", tz)
  return day(at) === day(new Date())
    ? at.toLocaleTimeString("zh-TW", {
        ...tz,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : at.toLocaleDateString("zh-TW", {
        ...tz,
        month: "numeric",
        day: "numeric",
      })
}
