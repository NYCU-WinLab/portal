"use client"

import { PlusIcon } from "lucide-react"
import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import { SettingsGroup, SettingsRow } from "@/components/settings-list"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import {
  addAlias,
  loadGravatar,
  removeAlias,
  removeAvatar,
  saveAvatar,
} from "./actions"
import { useAvatarPicker } from "./avatar-settings"

// The member's picture: every signed-in lab member sees it beside the name.
export function AvatarRow({
  name,
  src,
}: {
  name: string
  /** The picture now, null without one. */
  src: string | null
}) {
  const picker = useAvatarPicker(saveAvatar)
  const [removing, setRemoving] = React.useState(false)
  return (
    <SettingsGroup>
      <SettingsRow
        icon={
          <Avatar aria-hidden>
            {src && <AvatarImage src={src} alt="" />}
            <AvatarFallback>{Array.from(name.trim())[0] ?? "?"}</AvatarFallback>
          </Avatar>
        }
        label="頭像"
        note={src ? undefined : "還沒有頭像"}
      >
        <RowMenu label="頭像">
          <DropdownMenuItem onClick={picker.open}>
            {src ? "換頭像" : "上傳頭像"}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              report(loadGravatar(), "已載入 Gravatar").catch(() => {})
            }
          >
            從 Gravatar 載入
          </DropdownMenuItem>
          {src && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setRemoving(true)}>
                移除頭像
              </DropdownMenuItem>
            </>
          )}
        </RowMenu>
        {picker.dialog}
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title="移除頭像？"
          confirmLabel="移除"
          onConfirm={() => report(removeAvatar(), "已移除頭像")}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

// The names other members call this member by. Agents look them up with
// resolve_member, so "send this to mike" reaches the right person.
export function AliasGroup({ aliases }: { aliases: string[] }) {
  return (
    <SettingsGroup
      title="暱稱"
      action={
        <FormDialog
          trigger={
            <Button variant="ghost" size="icon" aria-label="新增暱稱">
              <PlusIcon />
            </Button>
          }
          title="新增暱稱"
          submitLabel="新增"
          onSubmit={(data) =>
            report(addAlias(String(data.get("alias") ?? "").trim()), "已新增")
          }
        >
          <FormField label="暱稱" required>
            <Input
              name="alias"
              maxLength={40}
              placeholder="球球、GitHub 帳號、英文名"
              autoComplete="off"
            />
          </FormField>
        </FormDialog>
      }
    >
      {aliases.map((alias) => (
        <SettingsRow key={alias} label={alias}>
          <RowMenu label={alias}>
            <DropdownMenuItem
              onClick={() =>
                report(removeAlias(alias), "已移除").catch(() => {})
              }
            >
              移除這個暱稱
            </DropdownMenuItem>
          </RowMenu>
        </SettingsRow>
      ))}
    </SettingsGroup>
  )
}
