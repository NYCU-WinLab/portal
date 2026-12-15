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
import { report } from "@/lib/report"

import { block, setMail, unblock } from "../actions"

const modes = [
  { value: "immediate", label: "立刻寄" },
  { value: "daily", label: "每天 1 封" },
  { value: "off", label: "不寄" },
]

// The two stored modes show as the more frequent one until the member
// picks, which sets both.
const shown = (a: string, b: string) =>
  [a, b].includes("immediate")
    ? "immediate"
    : [a, b].includes("daily")
      ? "daily"
      : "off"

function MailMode({ value, label }: { value: string; label: string }) {
  return (
    <Select
      value={value}
      items={modes}
      onValueChange={(mode) =>
        mode && report(setMail(mode), "已更新").catch(() => {})
      }
    >
      <SelectTrigger className="md:w-40" aria-label={label}>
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

// How the member hears of new messages by mail, and whom the member does
// not hear from.
export function SafetyForm({
  mail,
  blocked,
  members,
}: {
  mail: { messages: string; tasks: string }
  blocked: { id: string; name: string }[]
  members: Member[]
}) {
  const [pick, setPick] = React.useState<string | null>(null)
  return (
    <FieldList>
      <FieldRow label="寄信通知">
        <MailMode value={shown(mail.messages, mail.tasks)} label="寄信通知" />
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
          <div className="flex flex-col gap-2 md:flex-row">
            <MemberCombobox
              className="md:w-64"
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
