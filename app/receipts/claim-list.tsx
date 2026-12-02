"use client"

import { EmptyState } from "@/components/empty-state"
import { ExpandRow } from "@/components/expand-row"
import { FieldList, FieldRow } from "@/components/field-list"
import { AttachmentGroup } from "@/components/ui/attachment"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { Claim } from "@/lib/actions/receipts"
import {
  depositAccounts,
  type ExpenseStatus,
  expenseStatuses,
} from "@/lib/receipts"
import { report } from "@/lib/report"

import { editClaim } from "./actions"
import { date, totalTwd, totalUsd, twd, usd } from "./format"
import { Choice, FileItem } from "./shared"

/** "國科會、教育部": the projects a claim's expenses come from. */
export const claimProjects = (claim: Claim) =>
  [...new Set(claim.expenses.map((item) => item.project ?? "未填計畫"))].join(
    "、"
  )

// Claims with the newest expense first.
export function ClaimList({ claims }: { claims: Claim[] }) {
  const shown = claims
    .filter((claim) => claim.expenses.length > 0)
    .sort((a, b) => b.expenses[0].spentOn.localeCompare(a.expenses[0].spentOn))
  if (shown.length === 0) return <EmptyState noun="請款" />
  return (
    <ul className="flex stagger-rise flex-col border-t">
      {shown.map((claim) => (
        <ClaimItem key={claim.id} claim={claim} />
      ))}
    </ul>
  )
}

function ClaimItem({ claim }: { claim: Claim }) {
  const items = claim.expenses
  const save = (changes: Record<string, unknown>, done: string) =>
    report(editClaim({ id: claim.id, ...changes }), done).catch(() => {})
  return (
    <ExpandRow
      summary={
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="truncate font-medium">{claimProjects(claim)}</div>
            <div className="truncate text-muted-foreground tabular-nums">
              {date(items.at(-1)!.spentOn)} 至 {date(items[0].spentOn)}，
              {items.length} 筆
            </div>
          </div>
          <span className="hidden shrink-0 tabular-nums sm:inline">
            {totalTwd(items)}
          </span>
        </div>
      }
      actions={
        <Choice
          label="狀態"
          value={claim.status}
          options={expenseStatuses}
          onChange={(next) =>
            save(
              { status: next },
              `已改成${expenseStatuses[next as ExpenseStatus]}`
            )
          }
        />
      }
    >
      <div className="flex flex-col gap-6 pb-6">
        <FieldList>
          <FieldRow label="付款人">{claim.payer ?? "未填"}</FieldRow>
          <FieldRow label="負責人">{claim.handler ?? "未指定"}</FieldRow>
          <FieldRow label="存入">
            <Choice
              label="帳戶"
              value={claim.depositAccount}
              options={depositAccounts}
              onChange={(next) => save({ depositAccount: next }, "已儲存")}
            />
          </FieldRow>
          <FieldRow label="金額">
            <span className="tabular-nums">
              {[totalUsd(items), totalTwd(items)].filter(Boolean).join("，")}
            </span>
          </FieldRow>
        </FieldList>
        {claim.documents.length > 0 ? (
          <AttachmentGroup>
            {claim.documents.map((file) => (
              <FileItem
                key={file.id}
                file={file}
                detail={`涵蓋這筆請款的 ${items.length} 筆支出`}
              />
            ))}
          </AttachmentGroup>
        ) : (
          <p className="text-muted-foreground">
            還沒有信用卡帳單，從右上的上傳補上。
          </p>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>日期</TableHead>
              <TableHead>項目</TableHead>
              <TableHead className="text-right">USD</TableHead>
              <TableHead className="text-right">TWD</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="tabular-nums">
                  {date(item.spentOn)}
                </TableCell>
                <TableCell className="max-w-56 truncate" title={item.item}>
                  {item.item}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.currency === "USD" ? usd(item.amountCents) : ""}
                </TableCell>
                <TableCell
                  className={
                    item.amountTwd === null
                      ? "text-right text-muted-foreground"
                      : "text-right tabular-nums"
                  }
                >
                  {twd(item)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </ExpandRow>
  )
}
