"use client"

import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import { Button } from "@/components/ui/button"
import { CodeBlock } from "@/components/ui/code-block"
import {
  Dialog,
  DialogContent,
  DialogFooter,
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
  dropAgentAvatar,
  newAgentKey,
  saveAgentAvatar,
  setAgentDisabled,
} from "../chat/actions"
import { useSaveWebhook, WebhookUrlDialog } from "../inbox/settings/webhook-row"
import { useAvatarPicker } from "../profile/avatar-settings"

/** What the member does with one of their agents. */
export function AgentMenu({
  id,
  name,
  disabled,
  picture,
  webhook,
}: {
  id: string
  name: string
  disabled: boolean
  /** Whether it has a picture to remove. */
  picture: boolean
  /** Whether it has a webhook, which then has its own row. */
  webhook: boolean
}) {
  const [open, setOpen] = React.useState<
    "key" | "webhook" | "picture" | "stop" | null
  >(null)
  const [token, setToken] = React.useState<string | null>(null)
  const avatar = useAvatarPicker((base64) => saveAgentAvatar(id, base64))
  const { save, secretDialog } = useSaveWebhook(id)
  const only = (which: NonNullable<typeof open>) => ({
    open: open === which,
    onOpenChange: (next: boolean) => setOpen(next ? which : null),
  })

  return (
    <>
      <RowMenu label={name}>
        {!disabled && (
          <DropdownMenuItem onClick={() => setOpen("key")}>
            發金鑰
          </DropdownMenuItem>
        )}
        {!disabled && !webhook && (
          <DropdownMenuItem onClick={() => setOpen("webhook")}>
            設定 Webhook
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={avatar.open}>
          {picture ? "換頭像" : "上傳頭像"}
        </DropdownMenuItem>
        {picture && (
          <DropdownMenuItem onClick={() => setOpen("picture")}>
            移除頭像
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {disabled ? (
          <DropdownMenuItem
            onClick={() =>
              report(setAgentDisabled(id, false), "已啟用").catch(() => {})
            }
          >
            啟用這個 agent
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => setOpen("stop")}>
            停用這個 agent
          </DropdownMenuItem>
        )}
      </RowMenu>
      {avatar.dialog}
      <WebhookUrlDialog {...only("webhook")} save={save} />
      {secretDialog}
      <FormDialog
        {...only("key")}
        title={`發「${name}」的金鑰`}
        submitLabel="發金鑰"
        onSubmit={async (data) => {
          const pending = newAgentKey(id, String(data.get("name")).trim())
          await report(pending, "已發金鑰")
          const { result } = await pending
          if (result) setToken(result.token)
        }}
      >
        <FormField label="用在哪裡" required>
          <Input
            name="name"
            maxLength={60}
            placeholder="實驗室桌機"
            autoComplete="off"
          />
        </FormField>
      </FormDialog>
      <NewKey token={token} onClose={() => setToken(null)} />
      <ConfirmDialog
        {...only("picture")}
        title={`移除「${name}」的頭像？`}
        confirmLabel="移除"
        onConfirm={() => report(dropAgentAvatar(id), "已移除頭像")}
      />
      <ConfirmDialog
        {...only("stop")}
        title={`停用「${name}」？`}
        confirmLabel="停用"
        onConfirm={() => report(setAgentDisabled(id, true), "已停用")}
      />
    </>
  )
}

/** A new key, shown once, as the lines an agent needs. */
function NewKey({
  token,
  onClose,
}: {
  token: string | null
  onClose: () => void
}) {
  const origin = typeof window === "undefined" ? "" : window.location.origin
  return (
    <Dialog open={token !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>新金鑰</DialogTitle>
        </DialogHeader>
        {token && (
          <div className="flex min-w-0 flex-col gap-4">
            <CodeBlock title="金鑰" code={token} />
            <CodeBlock
              title="MCP"
              code={`claude mcp add --transport http portal-agent ${origin}/mcp --header "Authorization: Bearer ${token}"`}
            />
            <CodeBlock
              title="即時事件"
              code={`curl -N -H "Authorization: Bearer ${token}" ${origin}/api/inbox/stream`}
            />
          </div>
        )}
        <DialogFooter>
          <Button onClick={onClose}>好了</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
