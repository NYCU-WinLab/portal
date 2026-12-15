import { notFound } from "next/navigation"
import { ZodError } from "zod"

import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { listAgents } from "@/lib/actions/agents"
import { isAdmin } from "@/lib/actions/authz"
import { getChannel } from "@/lib/actions/chat"
import { Refusal, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { chatNav, chatPage } from "../../nav"
import { people } from "../../screen"
import {
  AddMembers,
  ArchiveChannel,
  ChannelDetails,
  LeaveChannel,
  NotifySelect,
  RemoveMember,
} from "./forms"

export const dynamic = "force-dynamic"

export default async function ChannelSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const actor = await requireActor(`/chat/${id}/settings`)
  const channel = await runAction(getChannel, actor, { channel_id: id }).catch(
    (error: unknown) => {
      if (error instanceof Refusal || error instanceof ZodError) notFound()
      throw error
    }
  )
  if (channel.kind === "dm") notFound()
  const [members, admin, { agents }] = await Promise.all([
    people(actor),
    isAdmin(actor, "portal"),
    runAction(listAgents, actor, {}),
  ])
  // A project channel follows its Keycloak group: nobody leaves, joins or
  // is removed by hand, and only agents of people in it can be added.
  const project = channel.group !== null
  const owner = channel.role === "owner" || admin
  const inIt = new Set(
    channel.members.map((m) => (m.kind === "agent" ? `@${m.handle}` : m.id))
  )
  const peopleIn = new Set(
    channel.members.flatMap((m) => (m.kind === "member" ? [m.id] : []))
  )
  const ownersIn = new Set(
    agents.flatMap((a) => (peopleIn.has(a.owner.id) ? [`@${a.handle}`] : []))
  )
  const addable = members.filter(
    (m) => !inIt.has(m.id) && (!project || ownersIn.has(m.id))
  )

  return (
    <PortalShell page={chatPage} nav={chatNav}>
      <div className="flex flex-col gap-12">
        <PageHeader
          title={`# ${channel.name}`}
          actions={
            channel.joined && !project && <LeaveChannel channelId={id} />
          }
        />
        {project && (
          <p className="text-muted-foreground">
            專案頻道：成員跟著 Keycloak 專案群組「{channel.group}
            」，加入或退出群組就會進出頻道，不能自己離開或移人。可以加自己的
            agent。
          </p>
        )}
        {owner && !project && (
          <ChannelDetails
            channelId={id}
            name={channel.name}
            topic={channel.topic ?? ""}
          />
        )}
        {channel.joined && (
          <section className="flex flex-col gap-6">
            <h2 className="font-semibold">通知</h2>
            <NotifySelect channelId={id} value={channel.notify ?? "all"} />
          </section>
        )}
        <section className="flex flex-col gap-6">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-semibold">成員</h2>
            {channel.joined && !channel.archived && addable.length > 0 && (
              <AddMembers channelId={id} members={addable} />
            )}
          </div>
          <ul className="flex stagger-rise flex-col">
            {channel.members.map((m) => (
              <li
                key={m.id}
                className="flex min-h-14 items-center gap-4 border-b border-border py-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{m.label}</span>
                  {m.handle && (
                    <span className="truncate text-muted-foreground">
                      @{m.handle}
                    </span>
                  )}
                </span>
                {m.role === "owner" && <Badge variant="outline">擁有者</Badge>}
                {((owner && (!project || m.kind === "agent")) ||
                  (m.kind === "agent" && m.owner_id === actor.userId)) &&
                  m.id !== actor.userId && (
                    <RemoveMember
                      channelId={id}
                      member={m.kind === "agent" ? `@${m.handle}` : m.id}
                      label={m.label}
                    />
                  )}
              </li>
            ))}
          </ul>
        </section>
        {owner && !project && (
          <section className="flex flex-col gap-6">
            <h2 className="font-semibold">封存</h2>
            <ArchiveChannel channelId={id} archived={channel.archived} />
          </section>
        )}
      </div>
    </PortalShell>
  )
}
