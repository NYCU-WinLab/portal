"use client"

import * as React from "react"
import { toast } from "sonner"

import { FileUpload } from "@/components/file-upload"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Claim } from "@/lib/actions/receipts"
import { depositAccounts } from "@/lib/receipts"
import { report } from "@/lib/report"
import { todayInTaipei } from "@/lib/rooms/time"

import { upload } from "./actions"
import { claimProjects, claimSpan } from "./claim-list"
import { number, text } from "./format"
import { ProjectCombobox } from "./project-combobox"
import { ACCEPT, Choice, encode, LIMIT } from "./shared"

const NEW = "__new__"
const currencies = { TWD: "台幣", USD: "美元" }
const claimFileKinds = {
  card_statement: "信用卡帳單",
  merged_invoice: "合併 Invoice",
}

// One upload: a receipt that records a new expense, or a card statement or
// merged invoice that covers a whole claim.
export function Upload({
  projects,
  claims,
}: {
  projects: string[]
  claims: Claim[]
}) {
  const [files, setFiles] = React.useState<File[]>([])
  const [target, setTarget] = React.useState(NEW)
  const [project, setProject] = React.useState<string | null>(null)
  const [currency, setCurrency] = React.useState("TWD")
  const targets: Record<string, string> = {
    [NEW]: "新的一筆支出",
    ...Object.fromEntries(
      claims.map((claim) => [
        claim.id,
        [
          `請款：${claimProjects(claim)}`,
          claimSpan(claim),
          claim.depositAccount && depositAccounts[claim.depositAccount],
        ]
          .filter(Boolean)
          .join("，"),
      ])
    ),
  }

  async function submit(data: FormData) {
    const [file] = files
    if (!file) {
      toast.error("請選檔案")
      throw new Error("no file")
    }
    const encoded = await encode(file)
    if (target !== NEW) {
      await report(
        upload({
          name: file.name.replace(/\.[^.]+$/, ""),
          kind: text(data, "kind"),
          claimId: target,
          ...encoded,
        }),
        "已上傳"
      )
    } else {
      await report(
        upload({
          name: text(data, "name"),
          kind: "receipt",
          currency,
          spentOn: text(data, "spentOn"),
          amount: number(data, "amount") ?? undefined,
          project,
          depositAccount:
            currency === "TWD"
              ? text(data, "depositAccount") || undefined
              : undefined,
          ...encoded,
        }),
        "已上傳"
      )
    }
    setFiles([])
  }

  return (
    <FormDialog
      trigger={<Button>上傳</Button>}
      onOpenChange={(open) => {
        if (!open) return
        setFiles([])
        setTarget(NEW)
        setProject(null)
        setCurrency("TWD")
      }}
      title="上傳收據"
      submitLabel="上傳"
      onSubmit={submit}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="receipt-file">檔案</Label>
        <FileUpload
          id="receipt-file"
          value={files}
          onValueChange={(next) => setFiles(next.slice(-1))}
          accept={ACCEPT}
          acceptLabel="PDF、JPG、PNG"
          maxSize={LIMIT}
          paste
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label>掛在</Label>
        <Choice
          label="掛在"
          value={target}
          options={targets}
          onChange={setTarget}
          className="w-full"
        />
      </div>
      {target === NEW ? (
        <>
          <div className="flex flex-col gap-2">
            <Label>幣別</Label>
            <Choice
              label="幣別"
              value={currency}
              options={currencies}
              onChange={setCurrency}
              className="w-full"
            />
          </div>
          <FormField label="名稱" required>
            <Input name="name" maxLength={200} />
          </FormField>
          <FormField label="日期" required>
            <Input name="spentOn" type="date" defaultValue={todayInTaipei()} />
          </FormField>
          <FormField label={`金額（${currency}）`}>
            <Input
              name="amount"
              inputMode={currency === "USD" ? "decimal" : "numeric"}
            />
          </FormField>
          <div className="flex flex-col gap-2">
            <Label htmlFor="upload-project">計畫</Label>
            <ProjectCombobox
              id="upload-project"
              projects={projects}
              value={project}
              onValueChange={setProject}
              className="w-full"
            />
          </div>
          {currency === "TWD" && (
            <div className="flex flex-col gap-2">
              <Label className="gap-1">
                存入
                <span aria-hidden className="text-destructive">
                  *
                </span>
              </Label>
              <Choice
                label="帳戶"
                name="depositAccount"
                options={depositAccounts}
                className="w-full"
              />
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <Label>種類</Label>
          <Choice
            label="種類"
            name="kind"
            value="card_statement"
            options={claimFileKinds}
            className="w-full"
          />
        </div>
      )}
    </FormDialog>
  )
}
