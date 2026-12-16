"use client"

import { WebhookIcon } from "lucide-react"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FieldList, FieldRow } from "@/components/field-list"
import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import { SettingsRow } from "@/components/settings-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CodeBlock } from "@/components/ui/code-block"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import {
  dropAgentWebhook,
  saveAgentWebhook,
  testAgentWebhook,
} from "../../chat/actions"
import { pingEvents, removeWebhook, saveWebhook } from "../actions"
import { when } from "../when"

type Webhook = {
  url: string
  disabled_at: string | null
  failures: number
  last_error: string | null
  last_success_at: string | null
}

const states = {
  ok: <Badge variant="success">正常</Badge>,
  retrying: <Badge variant="warning">重試中</Badge>,
  stopped: <Badge variant="destructive">已停用</Badge>,
}

/** Saves a webhook, the member's own or an agent's, and shows its secret
 * once. */
export function useSaveWebhook(agent?: string) {
  const [secret, setSecret] = React.useState<string | null>(null)
  async function save(url: string, rotate = false) {
    const pending = agent
      ? saveAgentWebhook(agent, url, rotate)
      : saveWebhook(url, rotate)
    await report(pending, "已儲存")
    const { result } = await pending
    if (result) setSecret(result.secret)
  }
  return {
    save,
    secretDialog: (
      <Dialog open={secret !== null} onOpenChange={() => setSecret(null)}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>簽章密鑰</DialogTitle>
          </DialogHeader>
          <CodeBlock title="簽章密鑰" code={secret ?? ""} />
        </DialogContent>
      </Dialog>
    ),
  }
}

export function WebhookUrlDialog({
  url,
  save,
  ...dialog
}: {
  url?: string
  save: (url: string) => Promise<void>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <FormDialog
      {...dialog}
      title={url ? "改 Webhook 網址" : "設定 Webhook"}
      submitLabel="儲存"
      onSubmit={(data) => save(String(data.get("url") ?? "").trim())}
    >
      <FormField label="網址（https）" required>
        <Input
          name="url"
          type="url"
          maxLength={500}
          placeholder="https://"
          defaultValue={url}
        />
      </FormField>
    </FormDialog>
  )
}

// Where the portal posts this member's inbox events, or with agent the
// notices of that agent. The secret is shown once, after saving; saving
// again re-enables a webhook that disabled itself after failures.
export function WebhookRow({
  webhook,
  agent,
}: {
  webhook: Webhook | null
  agent?: string
}) {
  const [open, setOpen] = React.useState<
    "url" | "status" | "rotate" | "remove" | null
  >(null)
  const { save, secretDialog } = useSaveWebhook(agent)
  const only = (name: NonNullable<typeof open>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  })

  const state = !webhook
    ? null
    : webhook.disabled_at
      ? "stopped"
      : webhook.last_error
        ? "retrying"
        : "ok"

  return (
    <SettingsRow
      icon={<WebhookIcon />}
      label="Webhook"
      note={webhook?.url.replace(/^https:\/\//, "")}
      value={state && states[state]}
    >
      {webhook ? (
        <RowMenu label="Webhook">
          {state === "stopped" && (
            <DropdownMenuItem onClick={() => save(webhook.url).catch(() => {})}>
              重新啟用
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setOpen("status")}>
            看送達狀態
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              report(
                agent ? testAgentWebhook(agent) : pingEvents(),
                "已送出測試事件"
              ).catch(() => {})
            }
          >
            送測試事件
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setOpen("url")}>
            改網址
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setOpen("rotate")}>
            換簽章密鑰
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setOpen("remove")}>
            移除 Webhook
          </DropdownMenuItem>
        </RowMenu>
      ) : (
        <Button variant="outline" onClick={() => setOpen("url")}>
          設定
        </Button>
      )}
      <WebhookUrlDialog {...only("url")} url={webhook?.url} save={save} />
      {webhook && (
        <Dialog {...only("status")}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Webhook 送達狀態</DialogTitle>
            </DialogHeader>
            <FieldList>
              <FieldRow label="網址">
                <span className="break-all">{webhook.url}</span>
              </FieldRow>
              <FieldRow label="狀態">{state && states[state]}</FieldRow>
              <FieldRow label="上次送達">
                {webhook.last_success_at
                  ? when(new Date(webhook.last_success_at))
                  : "還沒送達過"}
              </FieldRow>
              {webhook.last_error && (
                <FieldRow label={`連續失敗 ${webhook.failures} 次`}>
                  <span className="break-all">{webhook.last_error}</span>
                </FieldRow>
              )}
            </FieldList>
          </DialogContent>
        </Dialog>
      )}
      <ConfirmDialog
        {...only("rotate")}
        title="換簽章密鑰？"
        confirmLabel="換"
        onConfirm={() => save(webhook?.url ?? "", true)}
      />
      <ConfirmDialog
        {...only("remove")}
        title="移除 Webhook？"
        confirmLabel="移除"
        onConfirm={() =>
          report(agent ? dropAgentWebhook(agent) : removeWebhook(), "已移除")
        }
      />
      {secretDialog}
    </SettingsRow>
  )
}
