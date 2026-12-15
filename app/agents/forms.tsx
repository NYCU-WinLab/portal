"use client"

import { Trash2Icon } from "lucide-react"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FieldList, FieldRow } from "@/components/field-list"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { CodeBlock } from "@/components/ui/code-block"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { report } from "@/lib/report"

import {
  newAgent,
  newAgentKey,
  revokeKey,
  setAgentDisabled,
  setAgentNotice,
  setPrimary,
} from "../chat/actions"

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim()

export function NewAgent() {
  return (
    <FormDialog
      trigger={<Button>建立 agent</Button>}
      title="建立 agent"
      submitLabel="建立"
      onSubmit={(data) =>
        report(
          newAgent(text(data, "handle").replace(/^@/, ""), text(data, "name")),
          "已建立"
        )
      }
    >
      <FormField label="名稱" required>
        <Input name="name" required maxLength={60} autoComplete="off" />
      </FormField>
      <FormField label="Handle" required>
        <Input
          name="handle"
          required
          maxLength={33}
          placeholder="kilo"
          autoComplete="off"
        />
      </FormField>
    </FormDialog>
  )
}

/** Issues a key and shows it once, as the lines an agent needs. */
export function NewKey({ agentId, name }: { agentId: string; name: string }) {
  const [token, setToken] = React.useState<string | null>(null)
  const origin = typeof window === "undefined" ? "" : window.location.origin
  return (
    <>
      <FormDialog
        trigger={<Button variant="outline">發金鑰</Button>}
        title={`發 ${name} 的金鑰`}
        submitLabel="發"
        onSubmit={async (data) => {
          const pending = newAgentKey(agentId, text(data, "name"))
          await report(pending, "已發金鑰")
          const { result } = await pending
          if (result) setToken(result.token)
        }}
      >
        <FormField label="金鑰名稱" required>
          <Input name="name" required maxLength={60} autoComplete="off" />
        </FormField>
      </FormDialog>
      <Dialog open={token !== null} onOpenChange={(o) => !o && setToken(null)}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>新金鑰</DialogTitle>
          </DialogHeader>
          {token && (
            <div className="flex flex-col gap-4">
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
            <Button onClick={() => setToken(null)}>好了</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function RevokeKey({ keyId, name }: { keyId: string; name: string }) {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="撤銷"
              onClick={() => setOpen(true)}
            />
          }
        >
          <Trash2Icon />
        </TooltipTrigger>
        <TooltipContent>撤銷</TooltipContent>
      </Tooltip>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`撤銷「${name}」？`}
        confirmLabel="撤銷"
        variant="destructive"
        onConfirm={() => report(revokeKey(keyId), "已撤銷")}
      />
    </>
  )
}

export function AgentToggle({
  agentId,
  disabled,
}: {
  agentId: string
  disabled: boolean
}) {
  return disabled ? (
    <Button
      variant="outline"
      onClick={() =>
        report(setAgentDisabled(agentId, false), "已啟用").catch(() => {})
      }
    >
      啟用
    </Button>
  ) : (
    <ConfirmDialog
      trigger={<Button variant="outline">停用</Button>}
      title="停用這個 agent？"
      confirmLabel="停用"
      onConfirm={() => report(setAgentDisabled(agentId, true), "已停用")}
    />
  )
}

const noticeRows = [
  { kind: "tasks", label: "指派給我的任務" },
  { kind: "mentions", label: "有人 @我" },
  { kind: "direct_messages", label: "私訊我" },
] as const

/** What the member's agents hear of: each on unless turned off. */
export function AgentNotices({
  settings,
}: {
  settings: Record<(typeof noticeRows)[number]["kind"], boolean>
}) {
  return (
    <FieldList>
      {noticeRows.map((row) => (
        <FieldRow key={row.kind} label={row.label}>
          <Switch
            checked={settings[row.kind]}
            aria-label={row.label}
            onCheckedChange={(on) =>
              report(
                setAgentNotice(row.kind, on),
                on ? "已開啟" : "已關閉"
              ).catch(() => {})
            }
          />
        </FieldRow>
      ))}
    </FieldList>
  )
}

/** The primary agent sits in the member's direct messages; one at most. */
export function PrimaryToggle({
  agentId,
  primary,
}: {
  agentId: string
  primary: boolean
}) {
  return primary ? (
    <ConfirmDialog
      trigger={<Button variant="outline">移出私訊</Button>}
      title="把這個 agent 移出你所有的私訊？"
      confirmLabel="移出"
      onConfirm={() => report(setPrimary(null), "已移出")}
    />
  ) : (
    <Button
      variant="outline"
      onClick={() => report(setPrimary(agentId), "已設為主要").catch(() => {})}
    >
      設為主要
    </Button>
  )
}
