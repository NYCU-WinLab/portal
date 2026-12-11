"use client"

import * as React from "react"

import { FieldList, FieldRow } from "@/components/field-list"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { report } from "@/lib/report"

import { block, setHold, setMail, unblock } from "../actions"

const modes = [
  { value: "immediate", label: "立刻寄" },
  { value: "daily", label: "每天 1 封" },
  { value: "off", label: "不寄" },
]

function MailMode({
  field,
  value,
  label,
}: {
  field: "mail_messages" | "mail_tasks"
  value: string
  label: string
}) {
  return (
    <Select
      value={value}
      items={modes}
      onValueChange={(mode) =>
        mode && report(setMail(field, mode), "已更新").catch(() => {})
      }
    >
      <SelectTrigger className="w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {modes.map((m) => (
          <SelectItem key={m.value} value={m.value}>
            {m.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// Whether the member's agents wait for leave before sending, and whom the
// member does not hear from.
export function SafetyForm({
  hold,
  mail,
  blocked,
  members,
}: {
  hold: boolean
  mail: { messages: string; tasks: string }
  blocked: { id: string; name: string }[]
  members: Member[]
}) {
  const [pick, setPick] = React.useState<string | null>(null)
  return (
    <FieldList>
      <FieldRow label="訊息寄信">
        <MailMode
          field="mail_messages"
          value={mail.messages}
          label="訊息寄信"
        />
      </FieldRow>
      <FieldRow label="工作寄信">
        <MailMode field="mail_tasks" value={mail.tasks} label="工作寄信" />
      </FieldRow>
      <FieldRow label={<label htmlFor="inbox-hold">Agent 寄出前問我</label>}>
        <Switch
          id="inbox-hold"
          checked={hold}
          onCheckedChange={(on) =>
            report(setHold(on), on ? "已開啟" : "已關閉").catch(() => {})
          }
        />
      </FieldRow>
      <FieldRow label="封鎖">
        <div className="flex flex-col gap-2">
          {blocked.length > 0 && (
            <ul className="flex flex-col">
              {blocked.map((m) => (
                <li key={m.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      report(unblock(m.id), "已解除").catch(() => {})
                    }
                  >
                    解除
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            <MemberCombobox
              className="sm:w-64"
              members={members.filter(
                (m) => !blocked.some((b) => b.id === m.id)
              )}
              value={pick}
              onValueChange={setPick}
            />
            <Button
              variant="outline"
              disabled={!pick}
              onClick={() =>
                pick &&
                report(block(pick), "已封鎖")
                  .then(() => setPick(null))
                  .catch(() => {})
              }
            >
              封鎖
            </Button>
          </div>
        </div>
      </FieldRow>
    </FieldList>
  )
}
