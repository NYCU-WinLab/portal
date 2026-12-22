import { expect, test } from "bun:test"

import {
  catchingUp,
  newer,
  type Press,
  type Snapshot,
  view,
} from "@/app/music/controls-state"

const item = (n: string, status = "queued") =>
  ({ id: `item-${n}`, status, track: { videoId: n } }) as never
const at = (
  version: number,
  current: string,
  upcoming: string[] = [],
  playing: object = {}
): Snapshot => ({
  playing: {
    current: item(current, "playing"),
    version,
    paused: false,
    volume: 40,
    autoplay: true,
    positionS: 60,
    state: "playing",
    error: null,
    online: true,
    ...playing,
  } as never,
  upcoming: upcoming.map((n) => item(n)),
  played: [item("z", "removed"), item("y", "done"), item("x", "skipped")],
})
const song = (snapshot: Snapshot, presses: Press[]) =>
  view(snapshot, presses).playing.current?.track.videoId
const skip = (from: string, count = 1): Press => ({
  kind: "skip",
  from: `item-${from}`,
  count,
})

test("the newest press wins over older ones", () => {
  const now = view(at(1, "a"), [
    { kind: "pause", paused: true, positionS: 61 },
    { kind: "volume", volume: 50 },
    { kind: "pause", paused: false, positionS: 61 },
    { kind: "volume", volume: 55 },
  ])
  expect(now.playing.paused).toBe(false)
  expect(now.playing.volume).toBe(55)
})

test("a press stays on top until the page reads the version it made", () => {
  const press: Press = { kind: "volume", volume: 70, settled: 5 }
  expect(view(at(4, "a"), [press]).playing.volume).toBe(70)
  // At 5 or later the server's word counts, also when someone else changed it.
  expect(view(at(5, "a", [], { volume: 70 }), [press]).playing.volume).toBe(70)
  expect(view(at(6, "a", [], { volume: 20 }), [press]).playing.volume).toBe(20)
})

test("an older player never replaces a newer one", () => {
  expect(newer(at(4, "a"), at(5, "b"))).toBe(false)
  expect(newer(at(5, "a"), at(5, "b"))).toBe(true)
})

test("three skips move three songs, and never one too many while they land", () => {
  const presses = [skip("a"), skip("b", 2)]
  expect(song(at(1, "a", ["b", "c", "d"]), presses)).toBe("d")
  // The first landed, its answer has not come back.
  expect(song(at(2, "b", ["c", "d"]), presses)).toBe("d")
  expect(song(at(3, "d"), presses)).toBe("d")
})

test("skipping past the known songs waits for the next one", () => {
  const now = view(at(1, "a"), [skip("a")])
  expect(now.waiting).toBe(true)
  expect(catchingUp(now, [])).toBe(true)
})

test("previous steps back past removed songs, then skip returns", () => {
  const back: Press = { kind: "previous", from: "item-a", as: "made-1" }
  expect(song(at(1, "a", ["b"]), [back])).toBe("y")
  const again: Press = { kind: "previous", from: "made-1", as: "made-2" }
  expect(song(at(1, "a", ["b"]), [back, again])).toBe("x")
  const forward: Press = { kind: "skip", from: "made-1", count: 1 }
  expect(song(at(1, "a", ["b"]), [back, forward])).toBe("a")
})

test("pausing keeps the place; the button is behind until the room follows", () => {
  const press: Press = { kind: "pause", paused: true, positionS: 72 }
  const now = view(at(1, "a"), [press])
  expect(now.playing.positionS).toBe(72)
  expect(catchingUp(now, [press])).toBe(true)
  const done = view(at(2, "a", [], { paused: true, state: "idle" }), [])
  expect(catchingUp(done, [])).toBe(false)
})
