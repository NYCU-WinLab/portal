import { z } from "zod"

import { adminAppsOf } from "@/lib/actions/authz"
import { ApiRefusal, checkApiKey } from "@/lib/actions/api-keys"
import { stannySessionUsable } from "@/lib/actions/stanny"
import {
  type Action,
  AGENT_ACTIONS,
  errorMessage,
  runAction,
} from "@/lib/actions/define"
import { actions, appOfAction } from "@/lib/actions/registry"
import { apiApps, memberApiAppKeys } from "@/lib/api-apps"
import { keycloakCloudCaller } from "@/lib/actions/developers"
import {
  isJwt,
  jwtAudiences,
  TokenRefused,
  verifyAppToken,
} from "@/lib/auth/keycloak-token"
import { CLOUD_SCOPE_ACTIONS, RECORDING_ACTIONS } from "@/lib/developers/policy"
import { developerApiAudience } from "@/lib/keycloak-registration"
import { isLabMember } from "@/lib/auth/member"
import { clientName } from "@/lib/client-name"
import contract from "@/contract/actions.json"
import { recordRefusal } from "@/lib/otel"

// The HTTP API: the same actions as MCP and the pages, run with an API key
// as its owner, in the apps the key names. Actions kept off MCP are kept
// off here too, for the same reasons, and so are actions in no app.

const noStore = { "cache-control": "no-store" }
// Uploads (receipts, trip files, sounds) come as base64 in the body.
const MAX_BODY_BYTES = 20 * 1024 * 1024

export const apiError = (
  status: number,
  error: string,
  headers: Record<string, string> = {}
) => Response.json({ error }, { status, headers: { ...noStore, ...headers } })

/** apiError for a refused call, recorded as a span. */
function refuse(
  status: number,
  error: string,
  attributes: { action?: string; key?: string; retryAfter?: number } = {}
) {
  recordRefusal("api refused", {
    "http.status": status,
    "action.name": attributes.action,
    "api_key.id": attributes.key,
    "refusal.reason": error.slice(0, 100),
  })
  // A 503 (keys or membership out of reach) is over in a moment.
  const retryAfter = attributes.retryAfter ?? (status === 503 ? 5 : undefined)
  return apiError(
    status,
    error,
    retryAfter ? { "retry-after": String(retryAfter) } : {}
  )
}

type KeyHolder = {
  userId: string
  keyId: string
  apps: Set<string>
  service?: string
  // Set for a Stanny session: the only actions it may call.
  actions?: Set<string>
  agent?: "stanny" | "account"
  agentId?: string
  // Set for a token from the lab's own app: the member on their own
  // device, who may run what a browser session may, the actions kept off
  // MCP for being a device's own (a push subscription, a call's media
  // credential) included.
  app?: true
  // With app: the Keycloak session the app signed in with.
  session?: string
  // Set for a Keycloak token of a /developers application with the cloud
  // scope: that application's name, acting for the member who consented,
  // in the cloud app only and only for CLOUD_SCOPE_ACTIONS.
  application?: string
}

/** The key in the Authorization header, or the response refusing it.
 * touch: false checks it without counting as a use (the change stream's
 * periodic recheck). A Stanny session is refused unless the route opts in
 * with stanny: true; only listing and running actions do. An agent key
 * likewise needs agents: true (actions and the inbox stream), so a route
 * that never thought about agents never lets one in. */
export async function authenticate(
  request: Request,
  {
    touch = true,
    stanny = false,
    agents = false,
    cloud = false,
  }: {
    touch?: boolean
    stanny?: boolean
    agents?: boolean
    cloud?: boolean
  } = {}
): Promise<KeyHolder | Response> {
  const token = /^Bearer (\S{1,4096})$/i.exec(
    request.headers.get("authorization") ?? ""
  )?.[1]
  if (!token) return refuse(401, "missing bearer key")
  if (isJwt(token)) {
    // Which verifier to use; each checks the signature and audience itself.
    if (!jwtAudiences(token).includes(developerApiAudience()))
      return appHolder(token)
    if (!cloud)
      return refuse(403, "an application token cannot be used here", {
        key: "application",
      })
    return applicationHolder(token)
  }
  if (token.length > 256) return refuse(401, "invalid or revoked key")
  if (token.startsWith("wst_") && !stanny)
    return refuse(403, "a Stanny session cannot be used here")
  if (token.startsWith("wag_") && !agents)
    return refuse(403, "an agent key cannot be used here")
  const check = await checkApiKey(token, { touch })
  if (!check.ok) return refuse(check.status, check.error)
  return {
    userId: check.userId,
    keyId: check.keyId,
    apps: new Set(check.apps),
    service: check.service,
    actions: check.actions ? new Set(check.actions) : undefined,
    agent: check.agent,
    agentId: check.agentId,
  }
}

/** The member a token from the lab's app acts for, while still in the lab. */
async function appHolder(token: string): Promise<KeyHolder | Response> {
  let userId, session
  try {
    ;({ userId, session } = await verifyAppToken(token))
  } catch (error) {
    if (!(error instanceof TokenRefused)) throw error
    return refuse(error.status, error.message, { key: "app" })
  }
  try {
    if (!(await isLabMember(userId)))
      return refuse(403, "no longer a lab member", { key: "app" })
  } catch {
    return refuse(503, "cannot reach Keycloak to check membership", {
      key: "app",
    })
  }
  return {
    userId,
    keyId: "app",
    apps: new Set(memberApiAppKeys),
    app: true,
    session,
  }
}

/** The member a /developers application's cloud token acts for, while
 * still in the lab. */
async function applicationHolder(token: string): Promise<KeyHolder | Response> {
  let caller
  try {
    caller = await keycloakCloudCaller(token)
  } catch (error) {
    if (!(error instanceof TokenRefused)) throw error
    return refuse(error.status, error.message, { key: "application" })
  }
  try {
    if (!(await isLabMember(caller.userId)))
      return refuse(403, "no longer a lab member", { key: "application" })
  } catch {
    return refuse(503, "cannot reach Keycloak to check membership", {
      key: "application",
    })
  }
  return {
    userId: caller.userId,
    keyId: `application:${caller.appId}`,
    apps: new Set(["cloud"]),
    actions: new Set([
      ...CLOUD_SCOPE_ACTIONS,
      ...(caller.postsRecordings ? RECORDING_ACTIONS : []),
    ]),
    application: caller.appName,
  }
}

/** Whether the key may call this action at all: on MCP, in an app, in
 * one of the key's apps, and on a Stanny session's list. Admin rights are
 * runAction's to check. */
function reachable(action: Action, holder: KeyHolder) {
  const app = appOfAction.get(action.name)
  if (holder.app) return !!app && holder.apps.has(app)
  return (
    !action.mcpExcludedBecause &&
    !!app &&
    holder.apps.has(app) &&
    (!holder.actions || holder.actions.has(action.name)) &&
    (holder.agent !== "account" || AGENT_ACTIONS.has(action.name))
  )
}

/** Runs one action with the key, answering the way an HTTP client expects:
 * 200 with the result, 400 when the action says no, the refusal's own
 * status for ApiRefusal. */
export async function runWithKey(
  request: Request,
  holder: KeyHolder,
  name: string,
  input: unknown
) {
  const action = actions.find((a) => a.name === name)
  // The name comes from the URL: capped, so a span never carries a long one.
  const who = { action: name.slice(0, 64), key: holder.keyId }
  if (!action || (action.mcpExcludedBecause && !holder.app))
    return refuse(404, `no action ${name}`, who)
  const app = appOfAction.get(name)
  if (!reachable(action, holder))
    return refuse(
      403,
      holder.agent === "account" && app && holder.apps.has(app)
        ? `an agent key cannot run ${name}`
        : app
          ? `this key is not allowed into ${app} (${apiApps[app]})`
          : `${name} cannot be called with an API key`,
      who
    )
  // The gateway in front of the portal appends the address it saw, so the
  // last entry is the one a client cannot set (issue 146).
  const ip =
    request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ||
    undefined
  // The body may have arrived after the session expired, was replaced or
  // its member left the lab.
  if (holder.agent === "stanny") {
    const usable = await stannySessionUsable(holder.keyId, holder.userId)
    if (usable === "unknown")
      return refuse(503, "cannot confirm membership now", who)
    if (usable === "gone") return refuse(401, "invalid or revoked key", who)
  }
  try {
    const result = await runAction(
      action,
      {
        userId: holder.userId,
        // The app is the member in person on their own phone (inPerson).
        via: holder.app ? "app" : "api",
        session: holder.session,
        tokenId: holder.app || holder.application ? undefined : holder.keyId,
        ip,
        service: holder.service,
        client: holder.application ?? clientName(request),
        agent: holder.agent,
        agentId: holder.agentId,
      },
      input
    )
    return Response.json(result ?? null, { headers: noStore })
  } catch (error) {
    if (error instanceof ApiRefusal)
      return refuse(error.status, error.message, {
        ...who,
        retryAfter: error.retryAfter,
      })
    return apiError(400, errorMessage(error))
  }
}

/** The body as text, up to maxBytes, or the response refusing it. */
export async function readText(
  request: Request,
  maxBytes: number
): Promise<string | Response> {
  // Read up to the limit and stop, whatever Content-Length claims.
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  while (reader) {
    // A client that hangs up mid-body (a poller closing, a laptop
    // sleeping) makes read() throw "aborted". Nobody is left to answer, so
    // it ends as 499, not as a server error.
    const chunk = await reader.read().catch(() => null)
    if (!chunk) return apiError(499, "client closed the request")
    const { done, value } = chunk
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return apiError(413, `body over ${maxBytes / 1024 / 1024} MB`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

/** The JSON body as the action's input; {} when there is none. */
export async function readInput(
  request: Request
): Promise<{ input: unknown } | Response> {
  const text = await readText(request, MAX_BODY_BYTES)
  if (text instanceof Response) return text
  if (!text.trim()) return { input: {} }
  try {
    return { input: JSON.parse(text) }
  } catch {
    return apiError(400, "body is not JSON")
  }
}

// Output schemas and hashes come from contract/actions.json, which
// `bun run api:check` keeps equal to the code.
const contractOf = new Map(
  contract.map((entry) => [entry.name, entry] as const)
)

/** The actions this key can call, with their input and output as JSON
 * Schema and a hash that changes when either does. */
export async function listForKey(holder: KeyHolder) {
  const adminOf = await adminAppsOf({
    userId: holder.userId,
    via: "api",
    agent: holder.agent,
    agentId: holder.agentId,
  })
  return actions
    .filter((action) => reachable(action, holder))
    .filter((action) => !action.admin || adminOf.has(action.admin))
    .map((action) => ({
      name: action.name,
      title: action.title,
      description: action.description,
      kind: action.kind,
      app: appOfAction.get(action.name),
      input: z.toJSONSchema(action.input, { io: "input" }),
      output: contractOf.get(action.name)?.output ?? {},
      hash: contractOf.get(action.name)?.hash ?? null,
    }))
}

export { noStore }
