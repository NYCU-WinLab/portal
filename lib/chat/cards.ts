// What a card in a chat message shows of an object: the words and picture of
// a search hit, and what the kinds with a look of their own add to it. Made
// by the card of the object's get action, as the viewer.
export type CardView = {
  title: string
  detail?: string
  /** A picture's address. */
  thumb?: string
} & (
  | { look?: undefined }
  | {
      look: "photo"
      id: string
      /** The photos of its set, this one first. */
      tiles: string[]
      liked: boolean
      likes: number
    }
  | { look: "bento"; open: boolean; order: string }
  | {
      look: "meeting"
      starts: string
      ends: string
      cancelled: boolean
      /** When this was read, for a first render that agrees everywhere. */
      now: string
    }
  | { look: "file"; preview: "pdf" | "image" | null }
  | {
      look: "meme"
      id: string
      /** A clip plays muted on a loop, like a GIF. */
      media: "image" | "video"
      width: number
      height: number
    }
  | {
      look: "music"
      position: number
      /** Null for a live stream. */
      length: number | null
      running: boolean
    }
)

const MINUTE = 60_000

/** How far off a meeting is, and how much that matters now. */
export function meetingWhen(
  meeting: { starts: string; ends: string; cancelled: boolean },
  now: number
): { text: string; tone: "muted" | "warning" | "success" } {
  if (meeting.cancelled) return { text: "已取消", tone: "muted" }
  if (now >= Date.parse(meeting.ends)) return { text: "已結束", tone: "muted" }
  const minutes = Math.ceil((Date.parse(meeting.starts) - now) / MINUTE)
  if (minutes <= 0) return { text: "進行中", tone: "success" }
  if (minutes < 60) return { text: `${minutes} 分鐘後`, tone: "warning" }
  const hours = Math.round(minutes / 60)
  if (hours < 24) return { text: `${hours} 小時後`, tone: "muted" }
  return { text: `${Math.round(hours / 24)} 天後`, tone: "muted" }
}

/** Weekday and time within a week from now, else the date before them. */
export function meetingTime(date: string, time: string, now: number) {
  const day = new Date(`${date}T00:00:00Z`)
  const week = `週${"日一二三四五六"[day.getUTCDay()]} ${time}`
  const away = Date.parse(`${date}T${time}:00+08:00`) - now
  if (away > -12 * 60 * MINUTE && away < 6 * 24 * 60 * MINUTE) return week
  return `${day.getUTCMonth() + 1}/${day.getUTCDate()} ${week}`
}
