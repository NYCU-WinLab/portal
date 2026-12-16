// A webhook per agent (issue 528), for an agent that is not always
// connected: its notices (owner.*, agent.*) are posted to an address its
// owner set, by the sender of the members' own webhooks (inbox-events.ts),
// with the same signature, backoff and switching off. An agent without one
// reads the stream or list_agent_notices as before. list_my_agents shows it.
import { z } from "zod"

import { manageable } from "@/lib/actions/agents"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { removeWebhook, saveWebhook } from "@/lib/actions/inbox-events"
import { db } from "@/lib/db"
import { inboxEvents } from "@/lib/db/inbox"

const agentId = z.uuid("找不到這個 agent")

/** The actor's own agent. An agent never sets where its owner's messages
 * are sent. */
async function own(actor: Actor, id: string) {
  if (actor.agent) throw new Refusal("agent 不能做這件事")
  return manageable(actor, id)
}

export const setAgentWebhook = defineAction({
  name: "set_agent_webhook",
  title: "設定 agent webhook",
  description:
    "Sets the webhook of one of the signed-in member's agents (agent_id from list_my_agents), for an agent that is not always connected: from now on each of its notices (owner.task.assigned, owner.mentioned, owner.direct_message, owner.announcement, agent.mentioned, agent.direct_message: the same JSON as list_agent_notices) is posted to url, signed in X-Portal-Signature as v1=<hex HMAC-SHA256 of '<X-Portal-Timestamp>.<body>'> with the returned secret; reject a timestamp older than 5 minutes and an X-Portal-Event-Id already seen. Only public https urls. It turns itself off after repeated failures; saving again turns it back on and sends what it missed in the last 7 days. rotate_secret makes a new secret. Confirm the url with the member first: the portal will send the whole text of messages to them there.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    agent_id: agentId,
    url: z.string().trim().max(500),
    rotate_secret: z.boolean().default(false),
  }),
  run: async (actor, { agent_id, ...input }) => {
    const agent = await own(actor, agent_id)
    if (agent.disabledAt) throw new Refusal("這個 agent 已停用")
    return saveWebhook({ agentId: agent.id }, input)
  },
})

export const removeAgentWebhook = defineAction({
  name: "remove_agent_webhook",
  title: "移除 agent webhook",
  description:
    "Removes the webhook of one of the signed-in member's agents; nothing more is posted. The agent still reads its notices on the stream or with list_agent_notices.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ agent_id: agentId }),
  run: async (actor, input) =>
    removeWebhook({ agentId: (await own(actor, input.agent_id)).id }),
})

export const pingAgentWebhook = defineAction({
  name: "ping_agent_webhook",
  title: "送 agent 測試事件",
  description:
    "Adds an inbox.test event for one of the signed-in member's agents only, sent like a notice through its webhook and its stream: checks the whole path without writing to anyone.",
  kind: "mutation",
  additive: true,
  input: z.object({ agent_id: agentId }),
  run: async (actor, input) => {
    const agent = await own(actor, input.agent_id)
    await db
      .insert(inboxEvents)
      .values({ agentId: agent.id, type: "inbox.test" })
    return { ok: true }
  },
})
