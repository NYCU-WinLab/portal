import { describe, expect, test } from "bun:test"

import { isAdmin } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import { reviewDeveloperScopes } from "@/lib/actions/developers"
import { actions, appOfAction } from "@/lib/actions/registry"
import { CLOUD_SCOPE_ACTIONS } from "@/lib/developers/policy"

// Approving a scope request grants access to members' data (issue 778): a
// portal admin may do it by MCP or API key, nobody else by any route.
describe("review_developer_scopes", () => {
  const review = actions.find((a) => a.name === "review_developer_scopes")!
  const list = actions.find((a) => a.name === "list_developer_scope_requests")!

  test("is on MCP and the API, for portal admins only", () => {
    expect(review.mcpExcludedBecause).toBeUndefined()
    expect(list.mcpExcludedBecause).toBeUndefined()
    expect(review.admin).toBe("portal")
    expect(list.admin).toBe("portal")
    expect(appOfAction.get("review_developer_scopes")).toBeTruthy()
  })

  test("is marked destructive on MCP", () => {
    expect(review.additive).toBeUndefined()
    expect(review.idempotent).toBeUndefined()
    expect(list.kind).toBe("query")
  })

  test("an agent key is refused before anything runs", async () => {
    const input = { id: crypto.randomUUID(), approve: true, note: "ok" }
    for (const agent of ["account", "stanny"] as const) {
      const actor = { userId: "x", via: "api", agent } as const
      expect(runAction(reviewDeveloperScopes, actor, input)).rejects.toThrow()
    }
    expect(
      await isAdmin({ userId: "x", via: "api", agent: "stanny" }, "portal")
    ).toBe(false)
  })

  test("a cloud-scope token may not run it", () => {
    expect(CLOUD_SCOPE_ACTIONS.has("review_developer_scopes")).toBe(false)
    expect(CLOUD_SCOPE_ACTIONS.has("list_developer_scope_requests")).toBe(false)
  })
})
