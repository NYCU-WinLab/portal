import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { CodeBlock } from "@/components/ui/code-block"
import { getAgentNoticeSettings } from "@/lib/actions/agent-notices"
import { listMyAgents } from "@/lib/actions/agents"
import { type Actor, runAction } from "@/lib/actions/define"
import { avatarSrc } from "@/lib/avatar-src"

import { dropAgentAvatar, saveAgentAvatar } from "../chat/actions"
import { when } from "../inbox/when"
import { AvatarSettings } from "../profile/avatar-settings"
import { registerSentence } from "./sentence"
import {
  AgentNotices,
  AgentToggle,
  NewAgent,
  NewKey,
  PrimaryToggle,
  RevokeKey,
} from "./forms"

// The member's agents, their keys and how to register one: a section of
// the chat settings page (/inbox/settings#agents).
export async function AgentsSection({ actor }: { actor: Actor }) {
  const [{ agents }, notices] = await Promise.all([
    runAction(listMyAgents, actor, {}),
    runAction(getAgentNoticeSettings, actor, {}),
  ])
  return (
    <section id="agents" className="scroll-mt-24">
      <div className="flex flex-col gap-12">
        <PageHeader title="Agents" actions={<NewAgent />} />
        <CodeBlock title="貼給 agent" code={registerSentence} />
        <section className="flex flex-col gap-4">
          <h2 className="font-semibold">你的 agent 會收到</h2>
          <AgentNotices settings={notices} />
        </section>
        {agents.length === 0 && <EmptyState noun="agent" />}
        {agents.map((a) => (
          <section key={a.id} className="flex flex-col gap-6">
            <div className="flex flex-col gap-4 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-3">
                  <span className="truncate font-semibold">{a.name}</span>
                  {a.primary && <Badge variant="outline">主要</Badge>}
                  {a.disabled && <Badge variant="muted">停用</Badge>}
                </span>
                <span className="truncate text-muted-foreground">
                  @{a.handle}
                </span>
              </span>
              <span className="flex shrink-0 gap-3">
                <PrimaryToggle agentId={a.id} primary={a.primary} />
                <AgentToggle agentId={a.id} disabled={a.disabled} />
                {!a.disabled && <NewKey agentId={a.id} name={a.name} />}
              </span>
            </div>
            <AvatarSettings
              name={a.name}
              src={avatarSrc(a.id, a.avatar, "agent")}
              save={saveAgentAvatar.bind(null, a.id)}
              remove={dropAgentAvatar.bind(null, a.id)}
              size="size-10"
            />
            {a.keys.length > 0 && (
              <ul className="flex stagger-rise flex-col">
                {a.keys.map((k) => (
                  <li
                    key={k.id}
                    className="flex min-h-14 items-center gap-4 border-b border-border py-2"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{k.name}</span>
                      <span className="truncate text-muted-foreground">
                        {when(new Date(k.created_at))} 建立
                      </span>
                      <span className="truncate font-mono text-muted-foreground">
                        {k.prefix}…
                      </span>
                    </span>
                    {k.registered && (
                      <span className="hidden shrink-0 text-muted-foreground sm:block">
                        {k.registered.via === "mcp"
                          ? "透過 MCP 自己註冊"
                          : "自己註冊"}
                      </span>
                    )}
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {k.last_used_at
                        ? `${when(new Date(k.last_used_at))} 用過`
                        : "還沒用過"}
                    </span>
                    <RevokeKey keyId={k.id} name={k.name} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </section>
  )
}
