"use client"

import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { RowMenu } from "@/components/row-menu"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { report } from "@/lib/report"

import { revokeGrant } from "./actions"

/** The actions of an application the member signed in to. */
export function RevokeGrant({ id, app }: { id: string; app: string }) {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <RowMenu label={app}>
        <DropdownMenuItem onClick={() => setOpen(true)}>
          撤銷給它的授權
        </DropdownMenuItem>
      </RowMenu>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`撤銷給「${app}」的授權？`}
        confirmLabel="撤銷"
        onConfirm={() => report(revokeGrant(id), "已撤銷")}
      />
    </>
  )
}
