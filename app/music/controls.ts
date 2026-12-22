"use client"

import * as React from "react"
import { toast } from "sonner"

import {
  autoplay,
  like,
  pause,
  previous,
  skip,
  unlike,
  volume,
} from "./actions"
import {
  catchingUp,
  newer,
  type Press,
  type Snapshot,
  songBefore,
  unsettled,
  view,
} from "./controls-state"

// The presses live here, not in a component: the bar mounts again on every
// page. Each shows at once (controls-state.ts), then is sent, one at a time
// and in order, and stays on top until the page reads a player as new as the
// server's answer. A press that fails is taken back, with the reason.

/** Volume changes sent at most this often while a finger drags. */
const VOLUME_EVERY_MS = 200
/** No answer in this long counts as a failure. */
const ANSWER_MS = 10_000
/** What unmuting goes back to when this page never saw another level. */
const UNMUTED = 40

let snapshot: Snapshot | null = null
let presses: Press[] = []
let level = UNMUTED
const listeners = new Set<() => void>()
let store: { snapshot: Snapshot | null; presses: Press[] } = {
  snapshot,
  presses,
}
const changed = () => {
  store = { snapshot, presses }
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const empty: typeof store = { snapshot: null, presses: [] }

function receive(next: Snapshot) {
  if (!newer(next, snapshot)) return
  snapshot = next
  presses = unsettled(presses, next)
  if (next.playing.volume) level = next.playing.volume
  changed()
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

type Answer = {
  error?: string
  data?: { version?: number; itemId?: string; liked?: boolean }
}

async function answer(call: Promise<Answer>): Promise<Answer> {
  return Promise.race([
    call,
    wait(ANSWER_MS).then(() => ({ error: "沒有回應，請再試一次" })),
  ]).catch(() => ({ error: "連不上伺服器，請再試一次" }))
}

function send(press: Press): Promise<Answer> {
  switch (press.kind) {
    case "pause":
      return pause({ paused: press.paused })
    case "volume":
      return volume({ volume: press.volume })
    case "autoplay":
      return autoplay({ on: press.on })
    case "skip":
      return skip({
        itemId: press.from,
        count: press.count,
      })
    case "previous":
      return previous({})
  }
}

const sent = new WeakSet<Press>()
let sending = false
let volumeAt = 0

/** The first press not sent yet; a volume waits for the others, which it
 * neither changes nor depends on. */
function nextUp() {
  const unsent = presses.filter((one) => !sent.has(one))
  return unsent.find((one) => one.kind !== "volume") ?? unsent[0]
}

async function drain() {
  if (sending) return
  sending = true
  for (;;) {
    let press = nextUp()
    if (!press) break
    if (press.kind === "volume") {
      const early = volumeAt + VOLUME_EVERY_MS - Date.now()
      if (early > 0) await wait(early)
      // The finger moved on meanwhile: send where it is now.
      press = nextUp()
      if (!press) break
      if (press.kind === "volume") volumeAt = Date.now()
    }
    sent.add(press)
    const { error, data } = await answer(send(press))
    if (error) {
      const failed = press
      presses = presses.filter((one) => one !== failed)
      toast.error(error, { id: error })
    } else {
      // The song that came back had a made-up id until now.
      if (press.kind === "previous" && data?.itemId) {
        for (const one of presses)
          if ("from" in one && one.from === press.as) one.from = data.itemId
        press.as = data.itemId
      }
      press.settled = data?.version ?? 0
      if (snapshot) presses = unsettled(presses, snapshot)
    }
    changed()
  }
  sending = false
}

/** Shows a press at once and sends it. One of the same kind still waiting its
 * turn is replaced: only the newest is sent. */
function press(next: Press) {
  const last = presses.at(-1)
  if (last && !sent.has(last) && last.kind === next.kind) {
    if (last.kind === "skip" && next.kind === "skip")
      next = { ...last, count: last.count + next.count }
    if (next.kind !== "previous") presses = presses.slice(0, -1)
  }
  presses = [...presses, next]
  changed()
  void drain()
}

let made = 0

export type Controls = ReturnType<typeof useControls>

/** The player as this member should see it now, and its controls. */
export function useControls(given: Snapshot) {
  const held = React.useSyncExternalStore(
    subscribe,
    () => store,
    () => empty
  )
  React.useEffect(() => receive(given), [given])
  const base = newer(given, held.snapshot) ? given : held.snapshot!
  const now = view(base, held.presses)
  const { current } = now.playing
  return {
    ...now,
    behind: catchingUp(now, unsettled(held.presses, base)),
    canGoBack: !!songBefore(now),
    setPaused: (paused: boolean, positionS: number) =>
      press({ kind: "pause", paused, positionS }),
    setVolume: (volume: number) => {
      if (volume) level = volume
      press({ kind: "volume", volume })
    },
    toggleMute: () =>
      press({ kind: "volume", volume: now.playing.volume ? 0 : level }),
    setAutoplay: (on: boolean) => press({ kind: "autoplay", on }),
    skip: () => {
      if (current && !now.waiting)
        press({ kind: "skip", from: current.id, count: 1 })
    },
    previous: () => {
      if (current)
        press({
          kind: "previous",
          from: current.id,
          as: `previous-${made++}`,
        })
    },
  }
}

// Likes: per song, since the same song shows in the bar, the queue and the
// lists. The newest press wins; it is let go once the page reads it back.
type Like = { liked: boolean; done: boolean }
const likes = new Map<string, Like>()
const liking = new Set<string>()

async function sendLike(videoId: string, before: boolean) {
  if (liking.has(videoId)) return
  liking.add(videoId)
  let saved = before
  for (;;) {
    const wanted = likes.get(videoId)
    if (!wanted || wanted.done) break
    if (wanted.liked !== saved) {
      const { error } = await answer(
        (wanted.liked ? like : unlike)({ videoId })
      )
      if (error) {
        likes.delete(videoId)
        toast.error(error, { id: error })
        break
      }
      saved = wanted.liked
    }
    if (likes.get(videoId) === wanted)
      likes.set(videoId, { ...wanted, done: true })
  }
  liking.delete(videoId)
  changed()
}

/** Whether the member likes a song, as they last pressed it. */
export function useLike(videoId: string, liked: boolean) {
  const mine = React.useSyncExternalStore(
    subscribe,
    () => likes.get(videoId),
    () => undefined
  )
  React.useEffect(() => {
    if (mine?.done && mine.liked === liked) {
      likes.delete(videoId)
      changed()
    }
  }, [mine, liked, videoId])
  const shown = mine?.liked ?? liked
  return [
    shown,
    () => {
      likes.set(videoId, { liked: !shown, done: false })
      changed()
      void sendLike(videoId, liked)
    },
  ] as const
}
