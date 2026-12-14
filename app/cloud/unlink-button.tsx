"use client"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { report } from "@/lib/report"

import { unlinkCloudAction } from "./actions"
import { forgetAll } from "./listings"

export function UnlinkButton() {
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">取消連結</Button>}
      title="取消連結 Nextcloud？"
      confirmLabel="取消連結"
      variant="default"
      onConfirm={() =>
        report(unlinkCloudAction(), "已取消連結").then(forgetAll)
      }
    />
  )
}
