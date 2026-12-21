import { beforeAll, describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Action } from "@/lib/actions/define"
import { Refusal } from "@/lib/refusal"
import {
  checkConfirm,
  CONFIRM_TTL_SECONDS,
  confirmMatches,
} from "@/lib/mcp/confirm"
import { servedInput } from "@/lib/mcp/server"

beforeAll(() => {
  process.env.BETTER_AUTH_SECRET ??= "test-secret-for-confirm-codes"
})

const action = {
  name: "delete_thing",
  title: "刪除東西",
  description: "Deletes one thing for good. Its owner only.",
  kind: "mutation",
  confirm: true,
  input: z.object({
    id: z.string(),
    when: z.coerce.date().optional(),
    note: z.string().default(""),
  }),
  run: async () => ({ deleted: true }),
} as unknown as Action

const member = { userId: "u1" }
const now = Date.UTC(2026, 11, 21, 12)

function codeFor(args: Record<string, unknown>, who = member, at = now) {
  const step = checkConfirm(action, who, { ...args, dry_run: true }, at)
  if (!("preview" in step)) throw new Error("no preview")
  return step.preview.confirm as string
}

const refused = (fn: () => unknown, code: string) => {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(Refusal)
    expect((error as Error).message.startsWith(code)).toBe(true)
    return
  }
  throw new Error("not refused")
}

describe("checkConfirm", () => {
  test("a dry run previews and runs nothing", () => {
    const step = checkConfirm(action, member, { id: "a", dry_run: true }, now)
    expect("preview" in step).toBe(true)
    if (!("preview" in step)) return
    expect(step.preview.dry_run).toBe(true)
    expect(step.preview.tool).toBe("delete_thing")
    expect(step.preview.would).toBe("Deletes one thing for good.")
    expect(step.preview.arguments).toEqual({ id: "a", note: "" })
  })

  test("the code from the dry run runs the same call", () => {
    const confirm = codeFor({ id: "a" })
    expect(checkConfirm(action, member, { id: "a", confirm }, now)).toEqual({
      run: { id: "a" },
    })
    // Defaults the parse fills in do not change the arguments.
    expect(
      "run" in checkConfirm(action, member, { id: "a", note: "", confirm }, now)
    ).toBe(true)
  })

  test("no code is refused", () => {
    refused(
      () => checkConfirm(action, member, { id: "a" }, now),
      "confirm_required"
    )
    refused(
      () => checkConfirm(action, member, { id: "a", confirm: "" }, now),
      "confirm_required"
    )
  })

  test("a code for other arguments, member, agent or tool is refused", () => {
    const confirm = codeFor({ id: "a" })
    refused(
      () => checkConfirm(action, member, { id: "b", confirm }, now),
      "confirm_mismatch"
    )
    refused(
      () => checkConfirm(action, member, { id: "a", note: "x", confirm }, now),
      "confirm_mismatch"
    )
    refused(
      () => checkConfirm(action, { userId: "u2" }, { id: "a", confirm }, now),
      "confirm_mismatch"
    )
    refused(
      () =>
        checkConfirm(
          action,
          { userId: "u1", agentId: "g1" },
          { id: "a", confirm },
          now
        ),
      "confirm_mismatch"
    )
    const other = { ...action, name: "delete_other" } as Action
    refused(
      () => checkConfirm(other, member, { id: "a", confirm }, now),
      "confirm_mismatch"
    )
  })

  test("a date argument is bound too", () => {
    const confirm = codeFor({ id: "a", when: "2026-12-21T00:00:00Z" })
    expect(
      "run" in
        checkConfirm(
          action,
          member,
          { id: "a", when: "2026-12-21T00:00:00Z", confirm },
          now
        )
    ).toBe(true)
    refused(
      () =>
        checkConfirm(
          action,
          member,
          { id: "a", when: "2026-12-22T00:00:00Z", confirm },
          now
        ),
      "confirm_mismatch"
    )
  })

  test("an expired or forged code is refused", () => {
    const confirm = codeFor({ id: "a" })
    const late = now + (CONFIRM_TTL_SECONDS + 1) * 1000
    refused(
      () => checkConfirm(action, member, { id: "a", confirm }, late),
      "confirm_mismatch"
    )
    const [expires, mac] = confirm.split(".")
    const longer = `${Number(expires) + 60}.${mac}`
    expect(
      confirmMatches(longer, member, "delete_thing", { id: "a", note: "" }, now)
    ).toBe(false)
    expect(confirmMatches("not-a-code", member, "delete_thing", {}, now)).toBe(
      false
    )
  })

  test("a bad argument fails the dry run as it would the call", () => {
    expect(() => checkConfirm(action, member, { dry_run: true }, now)).toThrow(
      /^id: .*Example: \{"id":"text","dry_run":true\}$/
    )
  })
})

describe("servedInput", () => {
  const validate = (schema: ReturnType<typeof servedInput>, value: unknown) =>
    schema["~standard"].validate(value) as { issues?: unknown[] }

  test("arguments a tool does not list are refused", () => {
    const plain = servedInput(z.object({ id: z.string() }))
    expect(validate(plain, { id: "a" }).issues).toBeUndefined()
    expect(
      validate(plain, { id: "a", extra: 1 }).issues?.length
    ).toBeGreaterThan(0)
  })

  test("a confirm tool takes dry_run and confirm, nothing more", () => {
    const schema = servedInput(z.object({ id: z.string() }), true)
    expect(validate(schema, { id: "a", dry_run: true }).issues).toBeUndefined()
    expect(validate(schema, { id: "a", confirm: "x" }).issues).toBeUndefined()
    expect(
      validate(schema, { id: "a", extra: 1 }).issues?.length
    ).toBeGreaterThan(0)
  })

  test("a refined input still extends", () => {
    const refined = z
      .object({ a: z.number(), b: z.number() })
      .refine((v) => v.a < v.b, "a before b")
    const schema = servedInput(refined, true)
    expect(
      validate(schema, { a: 1, b: 2, dry_run: true }).issues
    ).toBeUndefined()
    expect(validate(schema, { a: 2, b: 1 }).issues?.length).toBeGreaterThan(0)
  })
})

describe("every confirm tool", () => {
  test("its output schema takes the dry run preview", async () => {
    const { actions } = await import("@/lib/actions/registry")
    const { servedOutput } = await import("@/lib/mcp/output")
    const confirmed = actions.filter((a) => a.confirm && !a.mcpExcludedBecause)
    expect(confirmed.length).toBeGreaterThan(50)
    for (const a of confirmed) {
      const schema = servedOutput(a.name, true)
      if (!schema) continue
      const step = checkConfirm(
        { ...a, input: z.object({}) } as Action,
        member,
        { dry_run: true },
        now
      )
      if (!("preview" in step)) throw new Error(a.name)
      const result = (await schema["~standard"].validate(step.preview)) as {
        issues?: unknown[]
      }
      expect([a.name, result.issues]).toEqual([a.name, undefined])
    }
  })
})
