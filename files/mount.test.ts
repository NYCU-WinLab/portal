import { describe, expect, test } from "bun:test"

import { Mount } from "./mount"

// Times scaled down: 5 s becomes 50 ms, 60 s becomes 600 ms.
const LIMIT = 50
const CUT = 600

function watch(check: () => Promise<void>) {
  const seen = { up: 0, back: 0, down: 0, events: [] as string[] }
  const mount = new Mount(
    {
      check,
      up: async () => void (seen.up += 1),
      back: () => void (seen.back += 1),
      down: () => void (seen.down += 1),
      log: (event) => void seen.events.push(event),
    },
    20,
    LIMIT,
    CUT
  )
  return { mount, seen }
}

const hang = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

describe("Mount", () => {
  test("a stall shorter than the cut limit refuses new work but keeps transfers", async () => {
    let stall = 0
    const { mount, seen } = watch(() => hang(stall))
    await mount.look()
    expect(mount.ready).toBe(true)
    expect(seen.up).toBe(1)

    stall = 100 // 10 s in real time
    const looking = mount.look()
    await hang(LIMIT + 20)
    expect(mount.ready).toBe(false)
    await looking
    expect(mount.ready).toBe(true)
    expect(seen.down).toBe(0)
    expect(seen.events).toEqual(["storage_up", "storage_down", "storage_up"])
    // Nothing was cut, so nothing needs counting again.
    expect(seen.up).toBe(1)
    expect(seen.back).toBe(2)
  })

  test("no answer past the cut limit cuts transfers once", async () => {
    let stall = 0
    const { mount, seen } = watch(() => hang(stall))
    await mount.look()

    stall = 700 // 70 s in real time
    const looking = mount.look()
    await hang(CUT - 100)
    expect(mount.ready).toBe(false)
    expect(seen.down).toBe(0)
    // Checks asked for meanwhile wait for the one running.
    await mount.look()
    await looking
    expect(seen.down).toBe(1)
    expect(seen.events).toEqual([
      "storage_up",
      "storage_down",
      "storage_cut",
      "storage_up",
    ])
    // Cut, so it counts again before taking work.
    expect(seen.up).toBe(2)
  })

  test("a storage error cuts at once", async () => {
    let fail: Error | null = null
    const { mount, seen } = watch(async () => {
      if (fail) throw fail
    })
    await mount.look()
    fail = Object.assign(new Error("stale"), { code: "ESTALE" })
    await mount.look()
    expect(mount.ready).toBe(false)
    expect(seen.down).toBe(1)
    await mount.look()
    expect(seen.down).toBe(1)
  })

  test("an error after a short stall still cuts", async () => {
    let step: () => Promise<void> = async () => {}
    const { mount, seen } = watch(() => step())
    await mount.look()
    step = async () => {
      await hang(LIMIT + 50)
      throw Object.assign(new Error("io"), { code: "EIO" })
    }
    await mount.look()
    expect(seen.events).toEqual(["storage_up", "storage_down", "storage_cut"])
    expect(seen.down).toBe(1)
  })
})
