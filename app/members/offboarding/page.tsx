import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusMeta,
  FocusTitle,
} from "@/components/focus"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { adminAppsOf, requireAdminPage } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import {
  getMemberManagementMeta,
  listMemberOffboardings,
} from "@/lib/actions/member-lifecycle"
import { requireActor } from "@/lib/auth/session"

import { membersNav, membersPage } from "../nav"
import { OffboardingList } from "./offboarding-list"

export const dynamic = "force-dynamic"

export default async function MemberOffboardingPage() {
  const actor = await requireActor("/members/offboarding")
  await requireAdminPage(actor, ["accounts", "portal", "door", "meetings"])
  const [apps, { offboardings }] = await Promise.all([
    adminAppsOf(actor),
    runAction(listMemberOffboardings, actor, { includeCompleted: true }),
  ])

  const canEditMailRules = apps.has("accounts") || apps.has("portal")
  const meta = canEditMailRules
    ? await runAction(getMemberManagementMeta, actor, {})
    : null

  const openCases = offboardings.filter((c) => !c.completedAt)
  const actionableForMe = openCases.reduce(
    (sum, c) =>
      sum +
      c.items.filter(
        (i) => (i.status === "pending" || i.status === "failed") && i.canExecute
      ).length,
    0
  )

  return (
    <PortalShell page={membersPage} nav={membersNav}>
      <div className="flex flex-col gap-10">
        <PageHeader title="離校進度" />
        <Focus>
          <FocusLabel>進行中離校</FocusLabel>
          <FocusTitle>
            <FocusHighlight>{openCases.length}</FocusHighlight> 位成員
          </FocusTitle>
          <FocusMeta>
            <span>你有 {actionableForMe} 項可立即執行的待辦項目</span>
          </FocusMeta>
        </Focus>
        <OffboardingList
          offboardings={offboardings}
          canEditMailRules={canEditMailRules}
          googleGroupsConfigured={meta?.googleGroupsConfigured ?? false}
          manageableMailGroups={meta?.manageableMailGroups ?? []}
        />
      </div>
    </PortalShell>
  )
}
