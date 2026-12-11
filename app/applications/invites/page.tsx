import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { listMembers } from "@/lib/actions/admins"
import { listLabApplicationInvites } from "@/lib/actions/applications"
import { requireAdminPage } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

import { applicationsNav, applicationsPage } from "../nav"
import { InviteList } from "./invite-list"

export const dynamic = "force-dynamic"

export default async function ApplicationInvitesPage() {
  const actor = await requireActor("/applications/invites")
  await requireAdminPage(actor, "accounts")
  const [invites, members] = await Promise.all([
    runAction(listLabApplicationInvites, actor, {}),
    runAction(listMembers, actor, {}),
  ])

  return (
    <PortalShell page={applicationsPage} nav={applicationsNav}>
      <div className="flex flex-col gap-8">
        <PageHeader title="申請邀請" />
        <InviteList
          invites={invites}
          names={Object.fromEntries(members.map((m) => [m.id, m.name]))}
        />
      </div>
    </PortalShell>
  )
}
