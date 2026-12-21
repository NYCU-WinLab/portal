"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"

import {
  deleteApp,
  requestScopes,
  rotateSecret,
  setEnabled,
  updateApp,
} from "../actions"
import { AppFormFields, readDraft, type AppDraft } from "../app-form-fields"
import { SecretDialog } from "../secret-dialog"

export function AppActions({
  app,
  confidential,
  enabled,
  mine,
  admin,
  canRequest,
  keycloak,
}: {
  app: AppDraft & { id: string }
  confidential: boolean
  enabled: boolean
  mine: boolean
  admin: boolean
  canRequest: boolean
  /** A Keycloak client, the only kind that may ask for cloud. */
  keycloak: boolean
}) {
  const router = useRouter()
  const [secret, setSecret] = React.useState<string | null>(null)
  const [wantName, setWantName] = React.useState(false)
  const [wantGroups, setWantGroups] = React.useState(false)
  const [wantCloud, setWantCloud] = React.useState(false)
  const [open, setOpen] = React.useState<
    "scopes" | "secret" | "disable" | "delete" | null
  >(null)
  const only = (which: NonNullable<typeof open>) => ({
    open: open === which,
    onOpenChange: (next: boolean) => setOpen(next ? which : null),
  })

  // 修改 is what a developer does most; the rest is in one menu, what
  // stops or removes the application last.
  return (
    <div className="flex gap-2">
      <FormDialog
        trigger={<Button variant="outline">修改</Button>}
        title="修改應用程式"
        size="wide"
        submitLabel="儲存"
        onSubmit={(data) =>
          report(updateApp({ id: app.id, ...readDraft(data) }), "已儲存")
        }
      >
        <AppFormFields app={app} />
      </FormDialog>
      <RowMenu label={app.name}>
        {mine && canRequest && (
          <DropdownMenuItem onClick={() => setOpen("scopes")}>
            申請權限
          </DropdownMenuItem>
        )}
        {confidential && (
          <DropdownMenuItem onClick={() => setOpen("secret")}>
            換 secret
          </DropdownMenuItem>
        )}
        {!enabled && admin && (
          <DropdownMenuItem
            onClick={() =>
              report(setEnabled(app.id, true), "已啟用").catch(() => {})
            }
          >
            啟用這個應用程式
          </DropdownMenuItem>
        )}
        {((mine && canRequest) || confidential || (!enabled && admin)) && (
          <DropdownMenuSeparator />
        )}
        {enabled && (
          <DropdownMenuItem onClick={() => setOpen("disable")}>
            停用這個應用程式
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => setOpen("delete")}>
          刪除這個應用程式
        </DropdownMenuItem>
      </RowMenu>
      <FormDialog
        {...only("scopes")}
        title="申請權限"
        submitLabel="送出"
        onSubmit={(data) =>
          report(
            requestScopes({
              app_id: app.id,
              scopes: [
                ...(wantName ? ["name"] : []),
                ...(wantGroups ? ["groups"] : []),
                ...(wantCloud ? ["cloud"] : []),
              ],
              purpose: String(data.get("purpose") ?? ""),
            }),
            "已送出，等 Portal 管理員審核"
          )
        }
      >
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="want-name">姓名</Label>
          <Switch
            id="want-name"
            checked={wantName}
            onCheckedChange={setWantName}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="want-groups">實驗室群組</Label>
          <Switch
            id="want-groups"
            checked={wantGroups}
            onCheckedChange={setWantGroups}
          />
        </div>
        {keycloak && (
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="want-cloud">雲端檔案</Label>
            <Switch
              id="want-cloud"
              checked={wantCloud}
              onCheckedChange={setWantCloud}
            />
          </div>
        )}
        <FormField label="用途（至少 10 字）" required>
          <Textarea name="purpose" rows={3} minLength={10} maxLength={2000} />
        </FormField>
      </FormDialog>
      <ConfirmDialog
        {...only("secret")}
        title="換 secret 會讓所有人的授權失效"
        confirmLabel="換 secret"
        onConfirm={async () => {
          const { result, error } = await rotateSecret(app.id)
          if (error) {
            toast.error(error)
            throw new Error(error)
          }
          setSecret(result!.secret)
        }}
      />
      <ConfirmDialog
        {...only("disable")}
        title={`停用「${app.name}」？所有授權會失效${admin ? "" : "，只有 Portal 管理員能再啟用"}`}
        confirmLabel="停用"
        onConfirm={() => report(setEnabled(app.id, false), "已停用")}
      />
      <ConfirmDialog
        {...only("delete")}
        title={`刪除「${app.name}」？Client ID 與所有授權會一起刪除，無法復原`}
        confirmLabel="刪除"
        variant="destructive"
        onConfirm={async () => {
          await report(deleteApp(app.id), "已刪除")
          router.push("/developers")
        }}
      />
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
    </div>
  )
}
