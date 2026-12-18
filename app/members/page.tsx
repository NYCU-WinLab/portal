import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { adminAppsOf } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import {
  getMemberManagementMeta,
  listMemberOffboardings,
} from "@/lib/actions/member-lifecycle"
import { listLabMembers } from "@/lib/actions/members"
import { requireActor } from "@/lib/auth/session"

import { MemberList, type MemberManagementConfig } from "./member-list"
import { membersNav, membersPage } from "./nav"

export const dynamic = "force-dynamic"

export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>
}) {
  const { q } = await searchParams
  const actor = await requireActor("/members")
  const [members, apps] = await Promise.all([
    runAction(listLabMembers, actor, {}),
    adminAppsOf(actor),
  ])

  const hasAnyNavAdmin =
    apps.has("accounts") ||
    apps.has("portal") ||
    apps.has("door") ||
    apps.has("meetings")
  const canManageMembers = apps.has("accounts") || apps.has("portal")

  let management: MemberManagementConfig | null = null
  if (canManageMembers) {
    const [meta, offboardings] = await Promise.all([
      runAction(getMemberManagementMeta, actor, {}),
      runAction(listMemberOffboardings, actor, { includeCompleted: false }),
    ])
    const self = members.find((m) => m.user_id === actor.userId)
    management = {
      configured: meta.configured,
      cohorts: meta.cohorts,
      isPortalAdmin: meta.isPortalAdmin,
      isAccountsAdmin: meta.isAccountsAdmin,
      assignableStatuses: meta.assignableStatuses,
      selfKeycloakId: self?.id ?? null,
      canAddPresenter: apps.has("meetings"),
      openOffboardingIds: offboardings.offboardings.map(
        (o) => o.targetKeycloakId
      ),
    }
  }

  return (
    <PortalShell
      page={membersPage}
      nav={hasAnyNavAdmin ? membersNav : undefined}
    >
      <div className="flex flex-col gap-8">
        <PageHeader title="成員" />
        <MemberList
          members={members}
          initialQuery={typeof q === "string" ? q : ""}
          management={management}
        />
      </div>
    </PortalShell>
  )
}
