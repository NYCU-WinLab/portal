"use client"

import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { Input } from "@/components/ui/input"
import { NICKNAME_MAX } from "@/lib/chat/nickname"
import { report } from "@/lib/report"

import { rename } from "../actions"

/** Who is being renamed: a member or an agent in this channel. */
export type Renamed = { id: string; name: string; nickname: string | null }

/** One field: another name for someone in this channel. Empty shows the
 * real name, which the field shows as its placeholder, again. */
export function RenameDialog({
  channelId,
  who,
  onClose,
}: {
  channelId: string
  who: Renamed | null
  onClose: () => void
}) {
  return (
    <FormDialog
      open={!!who}
      onOpenChange={(open) => !open && onClose()}
      title={`改 ${who?.name ?? ""} 的名字`}
      submitLabel="儲存"
      onSubmit={(data) =>
        report(
          rename(
            channelId,
            who!.id,
            String(data.get("nickname") ?? "").trim() || null
          ),
          "已儲存"
        )
      }
    >
      <FormField label="在這裡叫">
        <Input
          name="nickname"
          defaultValue={who?.nickname ?? ""}
          placeholder={who?.name}
          maxLength={NICKNAME_MAX}
          autoComplete="off"
          autoFocus
        />
      </FormField>
    </FormDialog>
  )
}
