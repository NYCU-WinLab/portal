import { fromJSONSchema, type ZodType } from "zod"
import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server"

import contract from "@/contract/mcp-outputs.json"
import { previewJsonSchema } from "@/lib/mcp/confirm"

type Json = Record<string, unknown>

// contract/mcp-outputs.json is generated from each action's real return type
// (scripts/api-contract.ts), so the output schema MCP serves cannot drift
// from what the action returns. Imported, not read: the image has no
// contract folder.
const outputs = new Map(Object.entries(contract as Record<string, Json>))

/** MCP wants an object at the root. A union of objects is one: say so.
 * Other roots (an array, an object or null) go out as they are; the SDK
 * wraps them as { result } for 2025-era clients. */
function rooted(schema: Json): Json {
  const branches = schema.anyOf
  if (
    schema.type === undefined &&
    Array.isArray(branches) &&
    branches.every((b) => (b as Json).type === "object")
  )
    return { ...schema, type: "object" }
  return schema
}

/** The schema without additionalProperties: false. A client keeps the schema
 * it read when it connected and refuses a result that breaks it, so a strict
 * one would fail every call once a deploy adds an output field (issue 832).
 * The contract lists the fields of today; it does not promise no more. */
function open(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(open)
  if (!schema || typeof schema !== "object") return schema
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, v]) => !(key === "additionalProperties" && v === false))
      .map(([key, v]) => [key, open(v)])
  )
}

/** Whether a schema is an object, or a union of objects, at the root. */
export const rootIsObject = (schema: Json) =>
  schema.type === "object" ||
  (schema.type === undefined &&
    Array.isArray(schema.anyOf) &&
    schema.anyOf.every((b) => (b as Json).type === "object"))

/** The action's output schema in the contract, if any. */
export const contractOutput = (name: string) => outputs.get(name)

/** The action's output as a schema MCP can serve and validate with, or
 * undefined when the contract has none for this name. */
export function servedOutput(
  name: string,
  /** The tool needs a confirm (lib/mcp/confirm.ts): a dry run returns the
   * preview instead of the action's own output. */
  preview = false
): StandardSchemaWithJSON | undefined {
  const own = outputs.get(name)
  if (!own) return undefined
  const raw: Json =
    preview && rootIsObject(own)
      ? {
          anyOf: [
            ...(Array.isArray(own.anyOf) && own.type === undefined
              ? (own.anyOf as Json[])
              : [own]),
            previewJsonSchema as unknown as Json,
          ],
        }
      : own
  // Clients get the open schema; the server still checks its own answer
  // against the strict one.
  const json = open(rooted(raw)) as Json
  const zod: ZodType = fromJSONSchema(raw as never)
  const std = zod["~standard"]
  return {
    "~standard": {
      ...std,
      jsonSchema: { input: () => json, output: () => json },
    },
  } as StandardSchemaWithJSON
}

/** The JSON a client receives: Dates are strings, undefined drops out. */
export const asJson = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value))
