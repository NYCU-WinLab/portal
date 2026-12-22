"use client"

import * as React from "react"

import { useHold } from "@/components/new-version"
import { PlayerBarRow } from "@/components/player-bar"
import { Switch } from "@/components/ui/switch"
import type { nowPlaying } from "@/lib/actions/music"
import { cn } from "@/lib/utils"

import { useControls } from "./controls"
import type { Snapshot } from "./controls-state"

type Playing = Awaited<ReturnType<typeof nowPlaying.run>>

// Listening in the browser: the page plays the same songs as the lab, from
// the same queue, in an <audio> of its own. Only which song is current is
// followed: a song starts where the lab is, then plays on without waiting for
// the lab (the lab stops for a door greeting, the page does not), and a
// change of song, a skip or a cut-in, is followed at once. A song that ends
// first waits, silent, for the lab to move on.

// The songs held in this browser: the playing one and the next two, each
// fetched whole, so a bad connection later does not interrupt a song.
type Entry =
  | "loading"
  | { state: "ready"; url: string }
  | { state: "error"; message: string }
const files = new Map<string, Entry>()
const fileListeners = new Set<() => void>()
const changedFiles = () => fileListeners.forEach((listener) => listener())

function subscribeFiles(listener: () => void) {
  fileListeners.add(listener)
  return () => {
    fileListeners.delete(listener)
  }
}

async function download(id: string) {
  let entry: Entry
  try {
    const response = await fetch(
      `/api/music/audio?id=${encodeURIComponent(id)}`
    )
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: string
      } | null
      throw new Error(body?.error ?? `伺服器回應 ${response.status}`)
    }
    entry = { state: "ready", url: URL.createObjectURL(await response.blob()) }
  } catch (error) {
    entry = {
      state: "error",
      message:
        error instanceof TypeError
          ? "網路不穩，音檔沒載到"
          : error instanceof Error
            ? error.message
            : "取不到音檔",
    }
  }
  // Dropped while it came: nobody wants it any more.
  if (files.get(id) !== "loading") {
    if (typeof entry === "object" && entry.state === "ready")
      URL.revokeObjectURL(entry.url)
    return
  }
  files.set(id, entry)
  changedFiles()
}

/** Holds exactly these songs: fetches the new ones (and again one that
 * failed), lets go of the others. */
function wantFiles(ids: string[]) {
  let changed = false
  for (const [id, entry] of files) {
    if (ids.includes(id)) continue
    if (typeof entry === "object" && entry.state === "ready")
      URL.revokeObjectURL(entry.url)
    files.delete(id)
    changed = true
  }
  for (const id of ids) {
    const entry = files.get(id)
    if (
      entry !== undefined &&
      !(typeof entry === "object" && entry.state === "error")
    )
      continue
    changed ||= entry !== undefined
    files.set(id, "loading")
    void download(id)
  }
  if (changed) changedFiles()
}

function useFile(id: string | null) {
  return React.useSyncExternalStore(
    subscribeFiles,
    () => (id ? files.get(id) : undefined),
    () => undefined
  )
}

// An empty sound, played on the member's click: a browser lets a page make
// sound only after one, and the songs start later, when their files arrive.
const SILENCE =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA="

// Listening is kept here, not in a component, so it goes on while the member
// moves between pages with the engine. It stops shortly after the last engine
// is gone (a page without one): a page change mounts the next one well within
// that.
type Listening = { on: boolean; blocked: boolean }
let listening: Listening = { on: false, blocked: false }
const listeners = new Set<() => void>()
const setListening = (next: Partial<Listening>) => {
  listening = { ...listening, ...next }
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const useListening = () =>
  React.useSyncExternalStore(
    subscribe,
    () => listening,
    () => listening
  )

let element: HTMLAudioElement | null = null
const audio = () => (element ??= new Audio())
// The queue item whose song is in the element now.
let loaded: string | null = null
// Where the lab was when the page last heard, to start a song from.
let lab = { positionS: 0, running: false, at: 0 }

let mounted = 0
let stopping: ReturnType<typeof setTimeout> | undefined
function stop() {
  setListening({ on: false, blocked: false })
  if (element) {
    element.pause()
    element.removeAttribute("src")
    element.load()
  }
  loaded = null
  wantFiles([])
}

/** Plays along wherever the player bar may show; no interface. */
export function ListeningEngine({ snapshot }: { snapshot: Snapshot }) {
  const { playing, upcoming } = snapshot
  const { current } = playing
  // A pause pressed here stops this device at once, not after the server.
  const { paused } = useControls(snapshot).playing
  const { on } = useListening()
  // A page that comes back may not play before a click.
  useHold(on)

  const itemId = current?.id ?? null
  const live = !!current && !current.track.durationS
  const videoId = current && !live ? current.track.videoId : null
  const file = useFile(on ? videoId : null)
  const url =
    typeof file === "object" && file.state === "ready" ? file.url : null

  const wanted = on
    ? [
        ...new Set(
          [
            videoId,
            ...upcoming
              .slice(0, 2)
              .map((item) =>
                item.track.durationS ? item.track.videoId : null
              ),
          ].filter((id): id is string => !!id)
        ),
      ].join("\n")
    : ""
  React.useEffect(() => {
    wantFiles(wanted ? wanted.split("\n") : [])
  }, [wanted])

  React.useEffect(() => {
    mounted++
    clearTimeout(stopping)
    return () => {
      mounted--
      clearTimeout(stopping)
      stopping = setTimeout(() => {
        if (mounted === 0) stop()
      }, 1500)
    }
  }, [])

  const running = playing.state === "playing" && !paused
  React.useEffect(() => {
    lab = { positionS: playing.positionS, running, at: Date.now() }
  }, [playing.positionS, running, itemId])

  React.useEffect(() => {
    const element = audio()
    if (!on || !url || !itemId) {
      element.pause()
      if (loaded !== null) {
        loaded = null
        element.removeAttribute("src")
        element.load()
      }
      return
    }
    if (loaded !== itemId) {
      loaded = itemId
      const { positionS, running, at } = lab
      const start = positionS + (running ? (Date.now() - at) / 1000 : 0)
      element.src = url
      element.addEventListener(
        "loadedmetadata",
        () => {
          element.currentTime = Math.min(start, element.duration)
        },
        { once: true }
      )
    }
    if (paused) {
      element.pause()
      return
    }
    element
      .play()
      .then(() => setListening({ blocked: false }))
      .catch((error) => {
        if (error instanceof DOMException && error.name === "NotAllowedError")
          setListening({ blocked: true })
      })
  }, [on, url, itemId, paused])

  return null
}

/** The switch, in the bar's panel, with what is wrong under it. */
export function ListeningSwitch({ playing }: { playing: Playing }) {
  const { current } = playing
  const { on, blocked } = useListening()
  const live = !!current && !current.track.durationS
  const file = useFile(on && current && !live ? current.track.videoId : null)
  const note = !on
    ? null
    : blocked
      ? "播放被擋住了，關掉再打開試試"
      : !current || live
        ? null
        : file === undefined || file === "loading"
          ? "載入音檔中…"
          : file.state === "error"
            ? file.message
            : null
  return (
    <>
      {/* A live stream has no file, so the switch waits, with its choice
          kept: the next song listens again if it was on. */}
      <PlayerBarRow
        label={
          <span className={cn(live && "text-muted-foreground")}>
            {live ? "直播暫不支援在本機收聽" : "在本機收聽"}
          </span>
        }
      >
        <Switch
          aria-label="在本機收聽"
          checked={on}
          disabled={live}
          onCheckedChange={(next) => {
            if (next) {
              const element = audio()
              element.src = SILENCE
              void element.play().catch(() => {})
            }
            setListening({ on: next, blocked: false })
          }}
        />
      </PlayerBarRow>
      {note && (
        <p role="status" className="px-3 pb-2 text-muted-foreground">
          {note}
        </p>
      )}
    </>
  )
}
