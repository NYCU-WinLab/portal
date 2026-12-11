"use client"

import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ExpandRow } from "@/components/expand-row"
import { FieldList, FieldRow } from "@/components/field-list"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { AttachmentGroup } from "@/components/ui/attachment"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { Expense } from "@/lib/actions/receipts"
import {
  type ExpenseStatus,
  expenseStatuses,
  type Service,
  services,
} from "@/lib/receipts"
import { report } from "@/lib/report"

import { editExpense, remind, removeExpense, upload } from "./actions"
import { amount, date, ntd, number, text, twd, twdSum, usd } from "./format"
import { ProjectCombobox } from "./project-combobox"
import {
  ACCEPT,
  Choice,
  encode,
  FileItem,
  matchesService,
  RowMenu,
  useFilters,
} from "./shared"

// The value the service choice uses for "no service".
const NONE = "none"
const serviceChoices: Record<string, string> = {
  [NONE]: "無",
  ...Object.fromEntries(
    Object.entries(services).map(([key, { label }]) => [key, label])
  ),
}

/** What the expenses shown add up to in NT$, and how many have no NT$ yet. */
function serviceTotal(shown: Expense[]) {
  const missing = shown.filter((expense) => expense.amountTwd === null).length
  return [
    `${shown.length} 筆，合計 ${ntd(twdSum(shown))}`,
    missing > 0 && `${missing} 筆還沒有台幣金額`,
  ]
    .filter(Boolean)
    .join("，")
}

// Every expense, newest first, filtered by status, project and service. With
// a service picked, the NT$ total of what is shown comes first.
export function ExpenseList({
  expenses,
  projects,
  fileDetails,
}: {
  expenses: Expense[]
  projects: string[]
  /** Who uploaded each file and when, by file id. */
  fileDetails: Record<string, string>
}) {
  const { status, project, service, bar } = useFilters(projects)
  const shown = expenses.filter(
    (expense) =>
      (status === "all" || expense.status === status) &&
      (!project || expense.project === project) &&
      matchesService(expense.service, service)
  )
  return (
    <div className="flex flex-col gap-6">
      {bar}
      {service && shown.length > 0 && (
        <p className="tabular-nums">{serviceTotal(shown)}</p>
      )}
      {shown.length === 0 ? (
        <EmptyState noun="支出" />
      ) : (
        <ul
          key={`${status}-${project}-${service}`}
          className="flex stagger-rise flex-col border-t"
        >
          {shown.map((expense) => (
            <ExpenseItem
              key={expense.id}
              expense={expense}
              projects={projects}
              fileDetails={fileDetails}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

// One expense: a row that opens to its fields and its receipts.
function ExpenseItem({
  expense,
  projects,
  fileDetails,
}: {
  expense: Expense
  projects: string[]
  fileDetails: Record<string, string>
}) {
  const [editing, setEditing] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [reminding, setReminding] = React.useState(false)
  const [sending, setSending] = React.useState(false)
  const input = React.useRef<HTMLInputElement>(null)
  const usdExpense = expense.currency === "USD"
  const save = (changes: Record<string, unknown>, done: string) =>
    report(editExpense({ id: expense.id, ...changes }), done)

  async function attach(file: File) {
    setSending(true)
    try {
      const encoded = await encode(file).catch(() => null)
      if (!encoded) return void toast.error("檔案讀不出來")
      await report(
        upload({
          name: expense.item,
          kind: "receipt",
          expenseId: expense.id,
          ...encoded,
        }),
        "已上傳"
      ).catch(() => {})
    } catch {
      toast.error("上傳失敗")
    } finally {
      setSending(false)
    }
  }

  return (
    <ExpandRow
      summary={
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="truncate font-medium">{expense.item}</div>
            <div className="truncate text-muted-foreground tabular-nums">
              {[
                date(expense.spentOn),
                expense.project ?? "未填計畫",
                expenseStatuses[expense.status],
              ].join("，")}
            </div>
          </div>
          <span className="shrink-0 tabular-nums">{amount(expense)}</span>
        </div>
      }
      actions={
        <>
          <RowMenu>
            <DropdownMenuItem onClick={() => setEditing(true)}>
              修改
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setReminding(true)}>
              提醒上傳人
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDeleting(true)}>
              刪除
            </DropdownMenuItem>
          </RowMenu>
          <FormDialog
            open={reminding}
            onOpenChange={setReminding}
            title="提醒上傳人"
            submitLabel="寄出"
            onSubmit={(data) =>
              report(
                remind({
                  expenseId: expense.id,
                  message: text(data, "message"),
                }),
                "已排入寄送"
              )
            }
          >
            <FormField label="訊息" required>
              <Textarea name="message" rows={5} maxLength={1000} />
            </FormField>
          </FormDialog>
          <FormDialog
            open={editing}
            onOpenChange={setEditing}
            title="修改支出"
            submitLabel="儲存"
            onSubmit={(data) =>
              save(
                {
                  item: text(data, "item"),
                  spentOn: text(data, "spentOn"),
                  ...(usdExpense
                    ? {
                        amount: number(data, "amount"),
                        amountTwd: number(data, "amountTwd"),
                      }
                    : { amount: number(data, "amountTwd") }),
                },
                "已儲存"
              )
            }
          >
            <FormField label="名稱" required>
              <Input name="item" maxLength={200} defaultValue={expense.item} />
            </FormField>
            <FormField label="日期" required>
              <Input
                name="spentOn"
                type="date"
                defaultValue={expense.spentOn}
              />
            </FormField>
            {usdExpense && (
              <FormField label="金額（USD）">
                <Input
                  name="amount"
                  inputMode="decimal"
                  defaultValue={
                    expense.amountCents === null
                      ? ""
                      : (expense.amountCents / 100).toFixed(2)
                  }
                />
              </FormField>
            )}
            <FormField label={usdExpense ? "台幣金額" : "金額（TWD）"}>
              <Input
                name="amountTwd"
                inputMode="numeric"
                defaultValue={expense.amountTwd ?? ""}
              />
            </FormField>
          </FormDialog>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={`刪除「${expense.item}」？`}
            confirmLabel="刪除"
            onConfirm={() => report(removeExpense(expense.id), "已刪除")}
          />
        </>
      }
    >
      <div className="flex flex-col gap-6 pb-6">
        <FieldList>
          <FieldRow label="計畫">
            <ProjectCombobox
              projects={projects}
              value={expense.project}
              onValueChange={(next) =>
                save({ project: next }, "已儲存").catch(() => {})
              }
              placeholder="未填"
              aria-label={`${expense.item} 的計畫`}
              className="w-full sm:w-64"
            />
          </FieldRow>
          <FieldRow label="服務">
            <Choice
              label="服務"
              value={expense.service ?? NONE}
              options={serviceChoices}
              onChange={(next) =>
                save(
                  { service: next === NONE ? null : (next as Service) },
                  "已儲存"
                ).catch(() => {})
              }
              className="w-full sm:w-64"
            />
          </FieldRow>
          <FieldRow label="狀態">
            <Choice
              label="狀態"
              value={expense.status}
              options={expenseStatuses}
              onChange={(next) =>
                save(
                  { status: next },
                  `已改成${expenseStatuses[next as ExpenseStatus]}`
                ).catch(() => {})
              }
              className="w-full sm:w-64"
            />
          </FieldRow>
          <FieldRow label="付款人">{expense.payer ?? "未填"}</FieldRow>
          <FieldRow label="金額">
            <span className="tabular-nums">
              {usdExpense
                ? [usd(expense.amountCents) || "未填", twd(expense)].join("，")
                : twd(expense)}
            </span>
          </FieldRow>
        </FieldList>
        {expense.receipts.length > 0 ? (
          <AttachmentGroup>
            {expense.receipts.map((file) => (
              <FileItem
                key={file.id}
                file={{ ...file, kind: "receipt" }}
                detail={fileDetails[file.id] ?? ""}
              />
            ))}
          </AttachmentGroup>
        ) : (
          <div className="flex items-center justify-between gap-4">
            <p className="text-muted-foreground">還沒有收據。</p>
            <Button
              variant="outline"
              disabled={sending}
              onClick={() => input.current?.click()}
            >
              上傳收據
            </Button>
            <input
              ref={input}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ""
                if (file) void attach(file)
              }}
            />
          </div>
        )}
      </div>
    </ExpandRow>
  )
}
