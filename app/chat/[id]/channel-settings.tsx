"use client"

import { UserPlusIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { MemberPicker, type PickerMember } from "@/components/member-picker"
import {
  SettingsGroup,
  SettingsRow,
  SettingsSelect,
} from "@/components/settings-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import { addMembers, changeChannel, leave, setNotify } from "../actions"

const notifyModes = [
  { value: "all", label: "所有訊息" },
  { value: "mentions", label: "只有 @我" },
  { value: "none", label: "不通知" },
]

/** A channel's settings, in its side panel: one control per row. Its
 * members, and adding people, are in the members panel. */
export function ChannelSettings({
  channelId,
  name,
  topic,
  notify,
  group,
  joined,
  owner,
  archived,
}: {
  channelId: string
  name: string
  topic: string
  /** null: not in the channel, so nothing to be told about. */
  notify: string | null
  /** The Keycloak group a project channel follows. */
  group: string | null
  joined: boolean
  owner: boolean
  archived: boolean
}) {
  const router = useRouter()
  // A project channel follows its group: nobody renames, archives or leaves
  // it by hand.
  const manual = group === null
  return (
    <SettingsGroup>
      {notify !== null && (
        <SettingsSelect
          label="通知"
          value={notify}
          items={notifyModes}
          onValueChange={(next) =>
            report(setNotify(channelId, next), "已儲存").catch(() => {})
          }
        />
      )}
      {owner && manual && (
        <SettingsRow label={name} note={topic || undefined}>
          <FormDialog
            title="編輯頻道"
            submitLabel="儲存"
            trigger={<Button variant="outline">編輯</Button>}
            onSubmit={(data) =>
              report(
                changeChannel({
                  channel_id: channelId,
                  name: String(data.get("name") ?? ""),
                  topic: String(data.get("topic") ?? ""),
                }),
                "已儲存"
              )
            }
          >
            <FormField label="名稱" required>
              <Input name="name" defaultValue={name} required maxLength={80} />
            </FormField>
            <FormField label="說明">
              <Input name="topic" defaultValue={topic} maxLength={250} />
            </FormField>
          </FormDialog>
        </SettingsRow>
      )}
      {!manual && (
        <SettingsRow
          label="專案群組"
          value={<Badge variant="outline">{group}</Badge>}
        />
      )}
      {owner && manual && (
        <SettingsRow label={archived ? "已封存" : "封存"}>
          {archived ? (
            <Button
              variant="outline"
              onClick={() =>
                report(
                  changeChannel({ channel_id: channelId, archived: false }),
                  "已恢復"
                ).catch(() => {})
              }
            >
              恢復
            </Button>
          ) : (
            <ConfirmDialog
              trigger={<Button variant="outline">封存</Button>}
              title="封存這個頻道？"
              confirmLabel="封存"
              onConfirm={() =>
                report(
                  changeChannel({ channel_id: channelId, archived: true }),
                  "已封存"
                )
              }
            />
          )}
        </SettingsRow>
      )}
      {joined && manual && (
        <SettingsRow label="離開頻道">
          <ConfirmDialog
            trigger={<Button variant="outline">離開</Button>}
            title="離開這個頻道？"
            confirmLabel="離開"
            onConfirm={async () => {
              await report(leave(channelId), "已離開")
              router.push("/chat")
            }}
          />
        </SettingsRow>
      )}
    </SettingsGroup>
  )
}

/** Adds people to a channel, from the members panel's head. */
export function AddMembers({
  channelId,
  members,
}: {
  channelId: string
  members: PickerMember[]
}) {
  return (
    <MemberPicker
      title="加人"
      members={members}
      multiple
      confirmLabel="加入"
      trigger={
        <Button
          variant="ghost"
          size="icon"
          className="size-10"
          aria-label="加人"
        >
          <UserPlusIcon />
        </Button>
      }
      onConfirm={async (chosen) => {
        await report(addMembers(channelId, chosen), "已加入")
      }}
    />
  )
}
