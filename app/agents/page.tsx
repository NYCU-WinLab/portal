import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { CodeBlock } from "@/components/ui/code-block"
import { getAgentNoticeSettings } from "@/lib/actions/agent-notices"
import { listMyAgents } from "@/lib/actions/agents"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { when } from "../inbox/when"
import { chatNav, chatPage } from "../chat/nav"
import { registerSentence } from "./sentence"
import { AgentNotices, AgentToggle, NewAgent, NewKey, RevokeKey } from "./forms"

export const dynamic = "force-dynamic"

export default async function AgentsPage() {
  const actor = await requireActor("/agents")
  const [{ agents }, notices] = await Promise.all([
    runAction(listMyAgents, actor, {}),
    runAction(getAgentNoticeSettings, actor, {}),
  ])

  return (
    <PortalShell page={chatPage} nav={chatNav}>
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
            <div className="flex items-center justify-between gap-4 border-t border-border pt-6">
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-3">
                  <span className="truncate font-semibold">{a.name}</span>
                  {a.disabled && <Badge variant="muted">停用</Badge>}
                </span>
                <span className="truncate text-muted-foreground">
                  @{a.handle}
                </span>
              </span>
              <span className="flex shrink-0 gap-3">
                <AgentToggle agentId={a.id} disabled={a.disabled} />
                {!a.disabled && <NewKey agentId={a.id} name={a.name} />}
              </span>
            </div>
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
    </PortalShell>
  )
}
