// What the bar shows: the player as the server last told it, with the
// member's own presses on top until the server has caught up with each. No
// React and no network here, so scripts/music-controls.test.ts can run it.
import type { listPlayed, listQueue, nowPlaying } from "@/lib/actions/music"

type Playing = Awaited<ReturnType<typeof nowPlaying.run>>
type Item = Awaited<ReturnType<typeof listQueue.run>>["items"][number]
type Played = Awaited<ReturnType<typeof listPlayed.run>>["items"][number]

export type Snapshot = {
  playing: Playing
  /** The waiting songs, in order. */
  upcoming: Item[]
  /** Songs that ended, newest first. */
  played: Played[]
}

export type Press = {
  /** Sent or about to be; settled holds the server's version after it. */
  settled?: number
} & (
  | { kind: "pause"; paused: boolean; positionS: number }
  | { kind: "volume"; volume: number }
  | { kind: "autoplay"; on: boolean }
  /** from: the song on screen when it was pressed. */
  | { kind: "skip"; from: string; count: number }
  | { kind: "previous"; from: string; as: string }
)

export type View = Snapshot & {
  /** Skipped past every song this page knows: the next one is on its way. */
  waiting: boolean
}

/** Whether next has read the player later than now has: a page kept by the
 * router, or an answer that arrives late, must not turn the bar back. */
export const newer = (next: Snapshot, now: Snapshot | null) =>
  !now || next.playing.version >= now.playing.version

/** The presses the snapshot does not hold yet. */
export const unsettled = (presses: Press[], snapshot: Snapshot) =>
  presses.filter(
    (press) =>
      press.settled === undefined || press.settled > snapshot.playing.version
  )

/** The song previous would go back to: the last that ended and is not in the
 * queue now, as previous_song picks it. */
export function songBefore({ playing, upcoming, played }: Snapshot) {
  const live = new Set(
    [playing.current, ...upcoming].map((item) => item?.track.videoId)
  )
  return played.find(
    (item) => item.status !== "removed" && !live.has(item.track.videoId)
  )
}

export function view(snapshot: Snapshot, presses: Press[]): View {
  let now: View = { ...snapshot, waiting: false }
  const set = (playing: Partial<Playing>, rest: Partial<View> = {}) => {
    now = { ...now, ...rest, playing: { ...now.playing, ...playing } }
  }
  const start = { positionS: 0, state: "loading" as const, error: null }
  for (const press of unsettled(presses, snapshot)) {
    const { current } = now.playing
    if (press.kind === "pause")
      // Continuing keeps the place; the clock runs once the player says so.
      set({
        paused: press.paused,
        error: null,
        ...(press.paused
          ? { positionS: press.positionS }
          : now.playing.paused
            ? { state: "loading" as const }
            : {}),
      })
    else if (press.kind === "volume") set({ volume: press.volume })
    else if (press.kind === "autoplay") set({ autoplay: press.on })
    // The server may have moved on before its answer came back: then the song
    // it was pressed on is no longer the one on screen, and it is done.
    else if (!current || current.id !== press.from) continue
    else if (press.kind === "skip") {
      const next = now.upcoming[press.count - 1]
      set(next ? { current: next, ...start } : start, {
        upcoming: now.upcoming.slice(press.count),
        played: [
          ...now.upcoming.slice(0, press.count - 1).reverse(),
          current,
          ...now.played,
        ],
        waiting: !next,
      })
    } else {
      const last = songBefore(now)
      if (!last) continue
      set(
        { current: { ...last, id: press.as }, ...start, paused: false },
        { upcoming: [current, ...now.upcoming] }
      )
    }
  }
  return now
}

/** Whether the room has not caught up with what the bar shows. */
export function catchingUp({ playing, waiting }: View, pending: Press[]) {
  if (!playing.online) return false
  return (
    pending.some(({ kind }) => kind !== "volume" && kind !== "autoplay") ||
    waiting ||
    (playing.paused
      ? playing.state === "playing"
      : playing.state === "loading" || playing.state === "idle")
  )
}
