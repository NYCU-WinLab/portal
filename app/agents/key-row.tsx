"use client"

import { KeyRoundIcon } from "lucide-react"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FieldList, FieldRow } from "@/components/field-list"
import { RowMenu } from "@/components/row-menu"
import { SettingsRow } from "@/components/settings-list"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { report } from "@/lib/report"

import { revokeKey } from "../chat/actions"
import { when } from "../inbox/when"

/** One key of an agent. The row says where it is used and when it last was;
 * the rest opens from its menu. */
export function KeyRow({
  id,
  name,
  prefix,
  created,
  used,
  via,
}: {
  id: string
  name: string
  prefix: string
  created: string
  used: string | null
  /** How the agent registered itself; null for a key made here. */
  via: string | null
}) {
  const [open, setOpen] = React.useState<"facts" | "revoke" | null>(null)
  return (
    <SettingsRow
      icon={<KeyRoundIcon />}
      label={name}
      note={used ? `${when(new Date(used))} 用過` : "還沒用過"}
    >
      <RowMenu label={name}>
        <DropdownMenuItem onClick={() => setOpen("facts")}>
          看金鑰資料
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setOpen("revoke")}>
          撤銷這把金鑰
        </DropdownMenuItem>
      </RowMenu>
      <Dialog
        open={open === "facts"}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>金鑰資料</DialogTitle>
          </DialogHeader>
          <FieldList>
            <FieldRow label="用在哪裡">{name}</FieldRow>
            <FieldRow label="金鑰開頭">
              <span className="font-mono">{prefix}…</span>
            </FieldRow>
            <FieldRow label="建立">{when(new Date(created))}</FieldRow>
            <FieldRow label="上次使用">
              {used ? when(new Date(used)) : "還沒用過"}
            </FieldRow>
            <FieldRow label="來源">
              {via === "mcp"
                ? "agent 透過 MCP 註冊"
                : via
                  ? "agent 自己註冊"
                  : "在這裡發的"}
            </FieldRow>
          </FieldList>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={open === "revoke"}
        onOpenChange={(next) => !next && setOpen(null)}
        title={`撤銷「${name}」的金鑰？`}
        confirmLabel="撤銷"
        onConfirm={() => report(revokeKey(id), "已撤銷")}
      />
    </SettingsRow>
  )
}
