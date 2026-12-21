import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto"

import { z } from "zod"

import type { Action } from "@/lib/actions/define"
import { Refusal } from "@/lib/refusal"

/** How long a confirm code from a dry run stays good. */
export const CONFIRM_TTL_SECONDS = 10 * 60

/** The 2 arguments MCP adds to a tool whose action sets `confirm`. */
export const confirmFields = {
  dry_run: z
    .boolean()
    .optional()
    .describe(
      "true: change nothing; return a preview and the confirm code to run it."
    ),
  confirm: z
    .string()
    .max(64)
    .optional()
    .describe(
      "Required to run: the confirm code a dry_run with the same arguments returned, after the member agreed."
    ),
}

/** What a dry run returns. */
export const previewJsonSchema = {
  type: "object",
  properties: {
    dry_run: { type: "boolean", const: true },
    tool: { type: "string" },
    title: { type: "string" },
    would: { type: "string" },
    arguments: { type: "object" },
    confirm: { type: "string" },
    expires_at: { type: "string" },
    next: { type: "string" },
  },
  required: [
    "dry_run",
    "tool",
    "title",
    "would",
    "arguments",
    "confirm",
    "expires_at",
    "next",
  ],
  additionalProperties: false,
} as const

function key() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set")
  return Buffer.from(hkdfSync("sha256", secret, "", "portal-mcp-confirm", 32))
}

/** JSON with object keys sorted, so the same arguments give the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`
      )
      .join(",")}}`
  return JSON.stringify(value) ?? "null"
}

type Caller = { userId: string; agentId?: string }

function mac(caller: Caller, tool: string, args: unknown, expires: number) {
  return createHmac("sha256", key())
    .update(
      canonical([caller.userId, caller.agentId ?? null, tool, args, expires])
    )
    .digest("base64url")
    .slice(0, 22)
}

/** A code bound to this member, this tool, these exact arguments and an
 * expiry: `<unix seconds>.<mac>`. Stateless, so both versions running
 * during a deploy accept it. */
export function confirmCode(
  caller: Caller,
  tool: string,
  args: unknown,
  now = Date.now()
) {
  const expires = Math.floor(now / 1000) + CONFIRM_TTL_SECONDS
  return { code: `${expires}.${mac(caller, tool, args, expires)}`, expires }
}

/** Whether the code is one confirmCode gave for the same call, unexpired. */
export function confirmMatches(
  code: string,
  caller: Caller,
  tool: string,
  args: unknown,
  now = Date.now()
) {
  const match = /^(\d{10})\.([A-Za-z0-9_-]{22})$/.exec(code)
  if (!match) return false
  const expires = Number(match[1])
  const left = expires - Math.floor(now / 1000)
  if (left < 0 || left > CONFIRM_TTL_SECONDS) return false
  const want = Buffer.from(mac(caller, tool, args, expires))
  const got = Buffer.from(match[2])
  return want.length === got.length && timingSafeEqual(want, got)
}

/** One value the action's input takes for a field, to show in a refusal. */
function exampleOf(action: Action, field: string): unknown {
  const props = (
    z.toJSONSchema(action.input, { io: "input", unrepresentable: "any" }) as {
      properties?: Record<string, Record<string, unknown>>
    }
  ).properties
  const schema = props?.[field] ?? {}
  if (Array.isArray(schema.enum)) return schema.enum[0]
  if ("const" in schema) return schema.const
  if ("default" in schema) return schema.default
  if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000000"
  if (schema.format === "date-time") return "2026-12-21T10:00:00Z"
  if (schema.format === "date" || String(schema.pattern).includes("\\d{4}"))
    return "2026-12-21"
  if (schema.type === "integer" || schema.type === "number") return 1
  if (schema.type === "boolean") return true
  if (schema.type === "array") return []
  if (schema.type === "object") return {}
  return "text"
}

/** The first sentence of the description: what the tool does. */
const firstSentence = (text: string) =>
  (/^.*?[.!?](\s|$)/.exec(text)?.[0] ?? text).trim()

/**
 * Runs the confirm step for an action that sets `confirm`: a dry run
 * returns the preview, a call without a matching code is refused, and a
 * call with one returns the arguments to run with. The arguments are
 * compared after the action's own parse, so defaults do not change them.
 */
export function checkConfirm(
  action: Action,
  caller: Caller,
  raw: Record<string, unknown>,
  now = Date.now()
): { run: Record<string, unknown> } | { preview: Record<string, unknown> } {
  const { dry_run, confirm, ...rest } = raw
  const parsed = action.input.safeParse(rest)
  // Bound as the JSON a client sees, so a Date or other object parse makes
  // still counts; a bad argument fails as it would on the real call.
  const args: unknown = JSON.parse(
    JSON.stringify(parsed.success ? parsed.data : rest) ?? "null"
  )
  if (dry_run === true) {
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const field = String(issue?.path[0] ?? "arguments")
      const example = JSON.stringify({
        ...rest,
        [field]: exampleOf(action, field),
        dry_run: true,
      })
      throw new Refusal(
        `${field}: ${issue?.message ?? "invalid"}. Example: ${example}`
      )
    }
    const { code, expires } = confirmCode(caller, action.name, args, now)
    return {
      preview: {
        dry_run: true,
        tool: action.name,
        title: action.title,
        would: firstSentence(action.description),
        arguments: args as Record<string, unknown>,
        confirm: code,
        expires_at: new Date(expires * 1000).toISOString(),
        next: `Nothing was done. Show the member what ${action.name} would do with these arguments. Only once they agree, call ${action.name} again with the same arguments and confirm: "${code}" (good for ${CONFIRM_TTL_SECONDS / 60} minutes).`,
      },
    }
  }
  if (typeof confirm !== "string" || !confirm)
    throw new Refusal(
      `confirm_required: ${action.name} deletes data, mails people or acts on the door, so it needs the member's go-ahead. Call it with dry_run: true and the same arguments, show the member the preview, and once they agree call again with the confirm code it returns. Example: {...same arguments, "dry_run": true}, then {...same arguments, "confirm": "<code from the preview>"}.`
    )
  if (!confirmMatches(confirm, caller, action.name, args, now))
    throw new Refusal(
      `confirm_mismatch: the confirm code is expired, or was given for other arguments, another tool or another member. The confirm field must be the code a dry run of this exact call returned within ${CONFIRM_TTL_SECONDS / 60} minutes. Call ${action.name} with the same arguments and "dry_run": true again, show the member the new preview, then pass its code as "confirm".`
    )
  return { run: rest }
}
