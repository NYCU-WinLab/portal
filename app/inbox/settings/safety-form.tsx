"use client"

import * as React from "react"

import { FieldList, FieldRow } from "@/components/field-list"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { report } from "@/lib/report"

import { block, setHold, unblock } from "../actions"

// Whether the member's agents wait for leave before sending, and whom the
// member does not hear from.
export function SafetyForm({
  hold,
  blocked,
  members,
}: {
  hold: boolean
  blocked: { id: string; name: string }[]
  members: Member[]
}) {
  const [pick, setPick] = React.useState<string | null>(null)
  return (
    <FieldList>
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
