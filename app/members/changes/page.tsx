import { EmptyState } from "@/components/empty-state"
import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
} from "@/components/focus"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { requireAdminPage } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import { listMemberStatusChanges } from "@/lib/actions/member-lifecycle"
import { taipeiTime } from "@/lib/applications/review-display"
import { requireActor } from "@/lib/auth/session"
import type { LabStatus } from "@/lib/keycloak"
import { MEMBER_STATUS_LABELS } from "@/lib/member-lifecycle"

import { membersNav, membersPage } from "../nav"

export const dynamic = "force-dynamic"

function formatState(status: string | null, cohort: number | null) {
  const s =
    status && status in MEMBER_STATUS_LABELS
      ? MEMBER_STATUS_LABELS[status as LabStatus]
      : "未分組"
  return cohort ? `${s} ${cohort} 級` : s
}

export default async function MemberChangesPage() {
  const actor = await requireActor("/members/changes")
  await requireAdminPage(actor, ["accounts", "portal"])
  const { changes } = await runAction(listMemberStatusChanges, actor, {
    limit: 100,
  })

  return (
    <PortalShell page={membersPage} nav={membersNav}>
      <div className="flex flex-col gap-10">
        <PageHeader title="異動紀錄" />
        <Focus>
          <FocusLabel>最近紀錄</FocusLabel>
          <FocusTitle>
            <FocusHighlight>{changes.length}</FocusHighlight> 筆異動
          </FocusTitle>
        </Focus>
        {changes.length === 0 ? (
          <EmptyState noun="狀態異動紀錄" />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {changes.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{row.targetName}</span>
                    <span className="text-muted-foreground">
                      {row.targetUsername}
                    </span>
                    <span>
                      {formatState(row.beforeStatus, row.beforeCohort)} →{" "}
                      {formatState(row.afterStatus, row.afterCohort)}
                    </span>
                    {row.batchId && <Badge variant="outline">批次</Badge>}
                    {row.outcome !== "ok" && (
                      <Badge variant="destructive">
                        {row.outcome === "partial" ? "部分完成" : "失敗"}
                      </Badge>
                    )}
                  </div>
                  {(row.note || row.error) && (
                    <p
                      className={
                        row.error ? "text-destructive" : "text-muted-foreground"
                      }
                    >
                      {row.error ?? row.note}
                    </p>
                  )}
                </div>
                <div className="shrink-0 text-muted-foreground">
                  {row.actorName ?? "系統"}，{taipeiTime(row.at)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PortalShell>
  )
}
