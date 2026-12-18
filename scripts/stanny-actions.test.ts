import { describe, expect, test } from "bun:test"

import { actions, appOfAction } from "@/lib/actions/registry"
import {
  mayStartStannySession,
  START_LIMIT,
  STANNY_ACTIONS,
  STANNY_APPS,
  STANNY_DM_ACTIONS,
  STANNY_VOICE_ACTIONS,
  STANNY_DM_APPS,
  STANNY_CHANNEL_ACTIONS,
  STANNY_CHANNEL_APPS,
  stannySessionAccess,
} from "@/lib/actions/stanny"

// A Stanny session acts as the member who is talking, for an hour. The
// actions it may call are pinned here: each must exist, be reachable with a
// key, and need no admin right, so a voice command can never grant access
// or reach another member's data beyond what the member can see.
describe("Stanny sessions", () => {
  const byName = new Map(actions.map((a) => [a.name, a]))

  test("every listed action exists and an API key may call it", () => {
    for (const name of STANNY_ACTIONS) {
      const action = byName.get(name)
      expect(action, name).toBeDefined()
      expect(action!.mcpExcludedBecause, name).toBeUndefined()
      expect(appOfAction.get(name), name).toBeTruthy()
    }
  })

  test("no listed action needs an admin right", () => {
    for (const name of STANNY_ACTIONS)
      expect(byName.get(name)!.admin, name).toBeUndefined()
  })

  test("the apps are exactly those of the listed actions", () => {
    const apps = [...new Set(STANNY_ACTIONS.map((n) => appOfAction.get(n)))]
    expect(apps.sort()).toEqual([...STANNY_APPS].sort())
  })

  test("the session itself is kept off keys and MCP", () => {
    expect(byName.get("start_stanny_session")?.mcpExcludedBecause).toBeTruthy()
    expect(appOfAction.get("start_stanny_session")).toBeNull()
  })
})

describe("Stanny acting for an admin", () => {
  test("holds no admin rights, whoever the member is", async () => {
    const { isAdmin, adminAppsOf } = await import("@/lib/actions/authz")
    // Returns before asking the database: the actor kind alone decides.
    const actor = { userId: "x", via: "api", agent: "stanny" } as const
    expect(await isAdmin(actor, "portal")).toBe(false)
    expect(await isAdmin(actor, "bento")).toBe(false)
    expect((await adminAppsOf(actor)).size).toBe(0)
  })

  test("never lists the lab's phone numbers, student ids and emails", () => {
    expect(STANNY_ACTIONS as readonly string[]).not.toContain(
      "list_lab_members"
    )
  })

  test("never reads the calendar, whose feed URL outlives the session", () => {
    expect(STANNY_ACTIONS as readonly string[]).not.toContain(
      "get_member_calendar"
    )
  })
})

describe("Stanny start rate limit", () => {
  test("allows starts below the limit and refuses at it", () => {
    expect(START_LIMIT).toBe(6)
    expect(mayStartStannySession(0)).toBe(true)
    expect(mayStartStannySession(START_LIMIT - 1)).toBe(true)
    expect(mayStartStannySession(START_LIMIT)).toBe(false)
    expect(mayStartStannySession(START_LIMIT + 3)).toBe(false)
  })
})

describe("Stanny sessions by surface (issue 596)", () => {
  const byName = new Map(actions.map((a) => [a.name, a]))
  const memory = [
    "get_stanny_memory",
    "forget_stanny_memory",
    "save_stanny_profile",
    "record_stanny_usage",
  ]

  test("voice adds the memory, not the ledger or the dm", () => {
    const voice = stannySessionAccess("voice").actions as string[]
    expect(voice).toEqual([...STANNY_VOICE_ACTIONS])
    for (const name of STANNY_ACTIONS) expect(voice).toContain(name)
    expect(voice).toContain("get_stanny_memory")
    expect(voice).toContain("forget_stanny_memory")
    for (const name of [
      "record_stanny_usage",
      "list_stanny_dm",
      "post_stanny_reply",
    ])
      expect(voice).not.toContain(name)
    for (const name of STANNY_VOICE_ACTIONS) {
      expect(byName.get(name), name).toBeDefined()
      expect(byName.get(name)!.admin, name).toBeUndefined()
    }
  })

  test("the dm adds memory and the ledger, nothing admin", () => {
    const dm = stannySessionAccess("dm")
    for (const name of memory) expect(dm.actions as string[]).toContain(name)
    for (const name of STANNY_DM_ACTIONS) {
      expect(byName.get(name), name).toBeDefined()
      expect(byName.get(name)!.admin, name).toBeUndefined()
      expect(byName.get(name)!.mcpExcludedBecause, name).toBeUndefined()
    }
    const apps = [...new Set(STANNY_DM_ACTIONS.map((n) => appOfAction.get(n)))]
    expect(apps.sort()).toEqual([...STANNY_DM_APPS].sort())
  })

  test("meeting and anything else get nothing yet", () => {
    for (const surface of ["meeting", "other"])
      expect(stannySessionAccess(surface)).toEqual({ apps: [], actions: [] })
  })
})

describe("Stanny in a channel (issue 711)", () => {
  const byName = new Map(actions.map((a) => [a.name, a]))
  const channel = stannySessionAccess("channel")

  test("every listed action exists, is reachable and needs no admin", () => {
    for (const name of STANNY_CHANNEL_ACTIONS) {
      expect(byName.get(name), name).toBeDefined()
      expect(byName.get(name)!.admin, name).toBeUndefined()
      expect(byName.get(name)!.mcpExcludedBecause, name).toBeUndefined()
    }
    expect(channel.actions).toEqual([...STANNY_CHANNEL_ACTIONS])
    const apps = [
      ...new Set(STANNY_CHANNEL_ACTIONS.map((n) => appOfAction.get(n))),
    ]
    expect(apps.sort()).toEqual([...STANNY_CHANNEL_APPS].sort())
  })

  test("the only writes are the answer, the ledger and queuing a song", () => {
    const writes: string[] = STANNY_CHANNEL_ACTIONS.filter(
      (n) => byName.get(n)!.kind === "mutation"
    )
    expect(writes.sort()).toEqual(
      ["add_song", "post_stanny_answer", "record_stanny_usage"].sort()
    )
  })

  test("nothing only the asker may see: memory, search, messages, calendar", () => {
    for (const name of [
      "get_stanny_memory",
      "search",
      "search_messages",
      "list_messages",
      "list_stanny_dm",
      "get_member_calendar",
      "get_profile",
      "list_receipts",
      "list_leaves",
      "list_meetings",
    ])
      expect(channel.actions as string[]).not.toContain(name)
  })
})
