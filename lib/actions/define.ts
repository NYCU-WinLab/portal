import { z } from "zod"

import { requireAdmin } from "@/lib/actions/authz"
import { announceChange } from "@/lib/actions/changes"
import type { AdminApp } from "@/lib/apps"
import { reloadGreetings } from "@/lib/display"
import type { CardView } from "@/lib/chat/cards"
import type { CardKind } from "@/lib/chat/refs"
import { traced } from "@/lib/otel"
import { Refusal } from "@/lib/refusal"

/**
 * Who is acting: the signed-in member, and whether through a page, an MCP
 * client or an API key on /api/actions (recorded on the action's span).
 * tokenId (the API key's id) and ip come only with via api. via app is the
 * lab's iOS app on the member's own phone, signed in at Keycloak as on the
 * website: the member in person, like web (inPerson).
 */
export type Actor = {
  userId: string
  via: "web" | "mcp" | "api" | "app"
  tokenId?: string
  ip?: string
  // Set when a service key runs the action: the service's name. userId is
  // then the key's id, not a member.
  service?: string
  // Set when Stanny runs the action for the member (lib/actions/stanny.ts):
  // the member's own rights, never their admin rights. "account" is an
  // agent account (lib/actions/agents.ts) acting with its agent key: userId
  // is then its owner, for the owner's rights as a ceiling, and agentId the
  // agent, which is who it is in chat. It may run only AGENT_ACTIONS.
  agent?: "stanny" | "account"
  agentId?: string
  // The name the calling client gives itself (User-Agent), for the inbox
  // to show beside an agent's post. Self-reported.
  client?: string
  // Only with via app: the Keycloak session (sid) the app signed in with.
  session?: string
}

/**
 * Every read and write the portal does is one of these, defined once. Pages
 * call it through runAction, and lib/mcp/server.ts turns each one into a
 * tool, so what a member can do on a page an agent can do through MCP. An
 * action that must stay off MCP says why in mcpExcludedBecause;
 * scripts/check-actions.ts fails CI on an action missing from the registry.
 */
export type Action<
  Input extends z.ZodObject = z.ZodObject,
  Output = unknown,
> = {
  /** snake_case; also the MCP tool name. */
  name: string
  /** What a member calls it, in Chinese: the MCP tool title. */
  title: string
  /** For agents, in English: when to use it and what it returns. */
  description: string
  /** query reads, mutation writes; MCP marks queries read-only. */
  kind: "query" | "mutation"
  /** Set on a mutation that only adds its own new record and changes,
   * replaces or removes nothing else, sends no mail and touches no outside
   * system or the door. MCP marks it non-destructive, so a client may run it
   * without asking; every other mutation stays destructive. */
  additive?: true
  /** Set on a mutation that leaves the same state when run again with the
   * same input (a set, a remove of one record). MCP sends idempotentHint, so
   * a client may retry it safely. */
  idempotent?: true
  /** Set on a mutation that deletes data, mails people or acts on the door.
   * An MCP client must first call it with dry_run, show the member the
   * preview, and call again with the confirm code the preview returned
   * (lib/mcp/confirm.ts). Pages, the app and API keys run it directly. */
  confirm?: true
  input: Input
  run: (actor: Actor, input: z.infer<Input>) => Promise<Output>
  /** Only this app's admins may run it at all: runAction refuses anyone
   * else, and MCP leaves it out of their tool list. */
  admin?: AdminApp
  /** Set only to keep it off MCP, with the reason. */
  mcpExcludedBecause?: string
  /** Set when it changes what /api/door/greetings serves, so the door
   * speaker fetches it again right after the change. */
  refreshesDoorSpeaker?: true
  /** Set on a write only its own member sees (closing the release dialog),
   * so it does not refresh every open page in the lab. */
  quiet?: true
  /** Set on a chat write: announced as "chat:<name>", which the chat page
   * and the inbox stream follow and other open pages ignore, so a message
   * never refreshes every page in the lab. */
  live?: true
  /** Set on an object's get action: how chat draws the object as a card
   * (lib/actions/cards.ts), read as whoever is looking. Comes after run in
   * the definition, or TypeScript cannot tell what render gets. */
  card?: {
    kind: CardKind
    /** The object's page, with :id where its id goes (lib/chat/refs.ts), so
     * a pasted link becomes a card. */
    path: string
    /** Ids that are other pages under that address, such as a form. */
    not?: RegExp
    /** This action's input for an id from that address. */
    input: (id: string) => unknown
    render(output: Output, actor: Actor): CardView
    /** Names of the actions its buttons run or lead to. Only additive or
     * idempotent ones, and nothing the whole lab hears
     * (scripts/check-actions.ts). */
    buttons?: string[]
  }
}

export { Refusal }

/** The only actions an agent account may run, whatever route it came by:
 * the chat it takes part in, as itself, and an SSH certificate in its own
 * name once its owner allows it. Everything else (the owner's inbox,
 * profile, door, admin tools) is refused, so an agent key never reaches
 * what is its owner's alone. */
export const AGENT_ACTIONS: ReadonlySet<string> = new Set<string>([
  "list_channels",
  "get_channel",
  "list_messages",
  "search_messages",
  "send_chat_message",
  "edit_chat_message",
  "delete_chat_message",
  "add_message_reaction",
  "remove_message_reaction",
  "list_message_reactions",
  "get_card",
  "create_poll",
  "close_poll",
  "mark_channel_read",
  "set_channel_notify",
  "leave_channel",
  "list_agent_notices",
  "upload_chat_attachment",
  "get_chat_attachment",
  "remove_chat_attachment",
  "set_agent_avatar",
  "remove_agent_avatar",
  "issue_ssh_certificate",
])

/** Refused before any action an agent account may not run. */
export function requireAgentMay(actor: Actor, name: string) {
  if (actor.agent === "account" && !AGENT_ACTIONS.has(name))
    throw new Refusal("agent 帳號不能用這個動作")
}

/** Names of every action created, for the registry check. */
export const defined = new Set<string>()

/** Whether the member is acting in person: on the website or in the lab's
 * app, not through a program they gave a key or an MCP client. */
export const inPerson = (actor: Pick<Actor, "via">) =>
  actor.via === "web" || actor.via === "app"

export function defineAction<Input extends z.ZodObject, Output>(
  action: Action<Input, Output>
): Action<Input, Output> {
  defined.add(action.name)
  return action
}

/** Parses the input the same way for pages and MCP, then runs it. */
export async function runAction<Input extends z.ZodObject, Output>(
  action: Action<Input, Output>,
  actor: Actor,
  /** Untrusted input from a page or an MCP client; parsed here either way. */
  input: unknown
): Promise<Output> {
  return traced(
    `action ${action.name}`,
    { "action.name": action.name, "action.kind": action.kind, via: actor.via },
    async () => {
      requireAgentMay(actor, action.name)
      const parsed = action.input.parse(input)
      if (action.admin) await requireAdmin(actor, action.admin)
      const result = await action.run(actor, parsed)
      // Open pages refresh on this; a failed announcement never fails the
      // change itself.
      if (action.kind === "mutation" && !action.quiet)
        await announceChange(
          action.live ? `chat:${action.name}` : action.name
        ).catch(() => {})
      if (action.kind === "mutation" && action.refreshesDoorSpeaker)
        void reloadGreetings()
      return result
    },
    (error) => error instanceof Refusal || error instanceof z.ZodError
  )
}

/** What to tell a member when an action fails: the first input problem, or
 * the action's own message. */
export function errorMessage(error: unknown) {
  if (error instanceof z.ZodError) return error.issues[0]?.message ?? "輸入有誤"
  if (error instanceof Error) return error.message
  return "失敗了"
}
