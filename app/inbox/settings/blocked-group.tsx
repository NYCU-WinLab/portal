"use client"

import { PlusIcon } from "lucide-react"
import * as React from "react"

import { MemberAvatar } from "@/components/member-avatar"
import { MemberPicker, type PickerMember } from "@/components/member-picker"
import { RowMenu } from "@/components/row-menu"
import { SettingsGroup, SettingsRow } from "@/components/settings-list"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { report } from "@/lib/report"

import { block, unblock } from "../actions"

/** Whom the member does not hear from. */
export function BlockedGroup({
  blocked,
  members,
}: {
  blocked: { id: string; name: string }[]
  members: PickerMember[]
}) {
  return (
    <SettingsGroup
      title="封鎖的成員"
      action={
        <MemberPicker
          title="封鎖成員"
          members={members.filter((m) => !blocked.some((b) => b.id === m.id))}
          trigger={
            <Button variant="ghost" size="icon" aria-label="封鎖成員">
              <PlusIcon />
            </Button>
          }
          onPick={(id) => report(block(id), "已封鎖").catch(() => {})}
        />
      }
    >
      {blocked.map((m) => (
        <SettingsRow
          key={m.id}
          icon={<MemberAvatar id={m.id} name={m.name} />}
          label={m.name}
        >
          <RowMenu label={m.name}>
            <DropdownMenuItem
              onClick={() =>
                report(unblock(m.id), "已解除封鎖").catch(() => {})
              }
            >
              解除封鎖
            </DropdownMenuItem>
          </RowMenu>
        </SettingsRow>
      ))}
    </SettingsGroup>
  )
}
