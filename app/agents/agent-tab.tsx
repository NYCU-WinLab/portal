import { EmptyState } from "@/components/empty-state"
import { SectionHeader } from "@/components/page-header"
import { SettingsGroup, SettingsHead } from "@/components/settings-list"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { getAgentNoticeSettings } from "@/lib/actions/agent-notices"
import { getAgentSsh } from "@/lib/actions/agent-ssh"
import { listMyAgents } from "@/lib/actions/agents"
import { type Actor, runAction } from "@/lib/actions/define"
import { avatarSrc } from "@/lib/avatar-src"

import { WebhookRow } from "../inbox/settings/webhook-row"
import { AgentMenu } from "./agent-menu"
import { AgentInMessages, AgentNotices } from "./agent-settings"
import { KeyRow } from "./key-row"
import { NewAgent } from "./new-agent"
import { SshRow } from "./ssh-row"

// The member's agents, their keys and what they hear: a tab of the chat
// settings page (/inbox/settings?tab=agent).
export async function AgentTab({ actor }: { actor: Actor }) {
  const [{ agents }, notices] = await Promise.all([
    runAction(listMyAgents, actor, {}),
    runAction(getAgentNoticeSettings, actor, {}),
  ])
  const working = agents.filter((a) => !a.disabled)
  const ssh = new Map(
    await Promise.all(
      working.map(
        async ({ id }) =>
          [id, await runAction(getAgentSsh, actor, { agent_id: id })] as const
      )
    )
  )
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <SectionHeader title="我的 agent" actions={<NewAgent />} />
        {agents.length === 0 && <EmptyState noun="agent" />}
        {agents.map((a) => {
          const src = avatarSrc(a.id, a.avatar, "agent")
          return (
            <SettingsGroup
              key={a.id}
              head={
                <SettingsHead
                  icon={
                    <Avatar aria-hidden>
                      {src && <AvatarImage src={src} alt="" />}
                      <AvatarFallback>
                        {Array.from(a.name.trim())[0] ?? "?"}
                      </AvatarFallback>
                    </Avatar>
                  }
                  label={a.name}
                  badge={a.disabled && <Badge variant="muted">停用</Badge>}
                  note={`@${a.handle}`}
                >
                  <AgentMenu
                    id={a.id}
                    name={a.name}
                    disabled={a.disabled}
                    picture={!!src}
                    webhook={!!a.webhook}
                  />
                </SettingsHead>
              }
            >
              {a.keys.length > 0 &&
                a.keys.map((k) => (
                  <KeyRow
                    key={k.id}
                    id={k.id}
                    name={k.name}
                    prefix={k.prefix}
                    created={k.created_at}
                    used={k.last_used_at}
                    via={k.registered?.via ?? null}
                  />
                ))}
              {ssh.has(a.id) && (
                <SshRow id={a.id} name={a.name} ssh={ssh.get(a.id)!} />
              )}
              {a.webhook && <WebhookRow webhook={a.webhook} agent={a.id} />}
            </SettingsGroup>
          )
        })}
      </section>
      {agents.length > 0 && (
        <div className="flex flex-col gap-4">
          {working.length > 0 && (
            <AgentInMessages
              agents={working.map(({ id, name }) => ({ id, name }))}
              primary={working.find((a) => a.primary)?.id ?? null}
            />
          )}
          <AgentNotices settings={notices} />
        </div>
      )}
    </div>
  )
}
