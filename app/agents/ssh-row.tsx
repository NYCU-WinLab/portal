"use client"

import { ServerIcon } from "lucide-react"
import * as React from "react"

import { FieldList, FieldRow } from "@/components/field-list"
import { EmptyState } from "@/components/empty-state"
import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from "@/components/settings-list"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"

import { saveAgentSsh } from "../chat/actions"
import { when } from "../inbox/when"

type Ssh = {
  enabled: boolean
  services: { slug: string; name: string; on: boolean }[]
  source_addresses: string[]
  certificates: {
    id: string
    at: string
    status: string
    reason: string | null
    services: string[]
    valid_before: string | null
  }[]
}

const reasons: Record<string, string> = {
  not_ready: "CA 還沒開放",
  disabled: "agent 已停用",
  key_revoked: "金鑰已撤銷",
  ssh_off: "SSH 沒開",
  owner: "主人不是在籍成員",
  public_key: "公鑰格式不對",
  directory: "查不到成員資料",
  ca: "CA 沒有簽發",
}

const outcome = (one: Ssh["certificates"][number]) =>
  one.status === "refused"
    ? `拒絕：${reasons[one.reason ?? ""] ?? "沒有說明"}`
    : one.status === "issued" && one.valid_before
      ? `已發，到 ${when(new Date(one.valid_before))}`
      : one.status === "issued"
        ? "已發"
        : "沒有完成"

/** Whether the agent may log in to machines by itself, where, and what it
 * asked for. */
export function SshRow({
  id,
  name,
  ssh,
}: {
  id: string
  name: string
  ssh: Ssh
}) {
  const [open, setOpen] = React.useState<"settings" | "log" | null>(null)
  const only = (which: NonNullable<typeof open>) => ({
    open: open === which,
    onOpenChange: (next: boolean) => setOpen(next ? which : null),
  })
  const names = ssh.services.filter((s) => s.on).map((s) => s.name)
  return (
    <SettingsRow
      icon={<ServerIcon />}
      label="SSH 憑證"
      note={ssh.enabled ? names.join("、") || "沒有選服務" : "關閉"}
    >
      <RowMenu label={`${name} 的 SSH 憑證`}>
        <DropdownMenuItem onClick={() => setOpen("settings")}>
          設定
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setOpen("log")}>
          看紀錄
        </DropdownMenuItem>
      </RowMenu>
      {open === "settings" && (
        <SshSettings {...only("settings")} id={id} name={name} ssh={ssh} />
      )}
      <Dialog {...only("log")}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>「{name}」領過的憑證</DialogTitle>
          </DialogHeader>
          {ssh.certificates.length === 0 ? (
            <EmptyState noun="紀錄" />
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <FieldList>
                {ssh.certificates.map((one) => (
                  <FieldRow key={one.id} label={when(new Date(one.at))}>
                    {outcome(one)}
                  </FieldRow>
                ))}
              </FieldList>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </SettingsRow>
  )
}

function SshSettings({
  id,
  name,
  ssh,
  ...dialog
}: {
  id: string
  name: string
  ssh: Ssh
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [enabled, setEnabled] = React.useState(ssh.enabled)
  const [on, setOn] = React.useState(
    () => new Set(ssh.services.filter((s) => s.on).map((s) => s.slug))
  )
  return (
    <FormDialog
      {...dialog}
      title={`「${name}」的 SSH 憑證`}
      submitLabel="儲存"
      onSubmit={(data) =>
        report(
          saveAgentSsh({
            agent_id: id,
            enabled,
            services: [...on],
            source_addresses: String(data.get("sources") ?? "")
              .split(/[\s,，、]+/)
              .filter(Boolean),
          }),
          "已儲存"
        )
      }
    >
      <SettingsGroup>
        <SettingsSwitch
          label="可以自己領憑證"
          checked={enabled}
          onCheckedChange={setEnabled}
        />
      </SettingsGroup>
      <SettingsGroup title="能登入的服務">
        {ssh.services.map((service) => (
          <SettingsSwitch
            key={service.slug}
            label={service.name}
            checked={on.has(service.slug)}
            disabled={!enabled}
            onCheckedChange={(next) =>
              setOn((before) => {
                const after = new Set(before)
                if (next) after.add(service.slug)
                else after.delete(service.slug)
                return after
              })
            }
          />
        ))}
      </SettingsGroup>
      <FormField label="只能從這些位址連線（空白是不限）">
        <Textarea
          name="sources"
          rows={2}
          placeholder="203.0.113.7"
          defaultValue={ssh.source_addresses.join("\n")}
        />
      </FormField>
    </FormDialog>
  )
}
