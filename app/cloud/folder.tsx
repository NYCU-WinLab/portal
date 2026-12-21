import { notFound } from "next/navigation"

import { type ChatView } from "@/components/chat-layout"
import type { PickerMember } from "@/components/member-picker"
import { listMembers } from "@/lib/actions/admins"
import { type Actor, Refusal, runAction } from "@/lib/actions/define"
import { listFiles } from "@/lib/actions/files"
import { listFileShares } from "@/lib/actions/files-share"
import { listProjectGroups } from "@/lib/actions/rooms"
import { avatarSrc } from "@/lib/avatar-src"

import { FilesPane } from "./files"
import { daysUntil, row } from "./rows"
import { CloudScreen } from "./screen"
import { SharePane } from "./share-pane"

/** What may not be seen is not there. */
const orNotFound = (error: unknown) => {
  if (error instanceof Refusal) notFound()
  throw error
}

/** One folder: the top of the member's own files, or any they may see. */
export async function Folder({
  actor,
  id = null,
  shareId,
  view,
}: {
  actor: Actor
  id?: string | null
  /** The entry whose sharing is open at the right. */
  shareId?: string
  view?: ChatView
}) {
  const here = await runAction(listFiles, actor, { folder_id: id }).catch(
    orNotFound
  )
  const shared =
    here.role === "owner" && here.entries.find((e) => e.id === shareId)
  const own = here.role === "owner"
  const { project } = here
  // A project's folder starts the trail by itself; an archived one under
  // 已封存, where it is listed.
  const start = project
    ? project.archived
      ? [{ name: "已封存", href: "/cloud/archived" }]
      : []
    : [
        own
          ? { name: "我的檔案", href: "/cloud/mine" }
          : { name: "共用", href: "/cloud/shared" },
      ]
  return (
    <CloudScreen
      place={
        project
          ? project.archived
            ? "archived"
            : `project:${project.folder_id}`
          : own
            ? "mine"
            : "shared"
      }
      view={view}
      aside={shared && <Sharing actor={actor} {...shared} />}
    >
      <FilesPane
        folder={id}
        role={here.role}
        project={project?.folder_id === id ? project : undefined}
        trail={[
          ...start,
          ...here.trail.map((t) => ({ name: t.name, href: `/cloud/${t.id}` })),
        ]}
        rows={here.entries.map((e) => ({ ...row(e), shared: e.shared }))}
        current={shared ? shared.id : undefined}
      />
    </CloudScreen>
  )
}

async function Sharing({
  actor,
  id,
  name,
}: {
  actor: Actor
  id: string
  name: string
}) {
  const [{ shares, link }, members, { groups }] = await Promise.all([
    runAction(listFileShares, actor, { id }),
    runAction(listMembers, actor, {}),
    // Keycloak being away takes only the groups out of the list.
    runAction(listProjectGroups, actor, {}).catch(() => ({ groups: [] })),
  ])
  const face = new Map(members.map((m) => [m.id, avatarSrc(m.id, m.avatar)]))
  const has = (who: string) =>
    shares.some((s) => s.user_id === who || `group:${s.group}` === who)
  const people: PickerMember[] = [
    ...members
      .filter((m) => m.active && m.id !== actor.userId)
      .map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        image: face.get(m.id),
      })),
    ...groups.map((g) => ({
      id: `group:${g.name}`,
      name: g.label,
      group: true,
    })),
  ].filter((p) => !has(p.id))
  return (
    <SharePane
      key={id}
      id={id}
      name={name}
      people={people}
      shares={shares.map((s) => ({
        id: s.share_id,
        who: s.user_id ?? `group:${s.group}`,
        group: s.kind === "group",
        name: s.name,
        image: s.user_id ? face.get(s.user_id) : null,
        role: s.role,
      }))}
      link={
        link && {
          url: link.url,
          days: daysUntil(link.expires),
        }
      }
    />
  )
}
