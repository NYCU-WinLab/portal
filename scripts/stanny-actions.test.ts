import { describe, expect, test } from "bun:test"

import { actions, appOfAction } from "@/lib/actions/registry"
import { STANNY_ACTIONS, STANNY_APPS } from "@/lib/actions/stanny"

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
