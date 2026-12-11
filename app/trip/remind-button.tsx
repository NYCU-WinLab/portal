"use client"

import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"

import { remind } from "./actions"

// Asks one member, by mail, for what their files may be missing.
export function RemindButton({
  tripId,
  userId,
}: {
  tripId: string
  userId: string
}) {
  return (
    <FormDialog
      trigger={<Button variant="outline">提醒</Button>}
      title="提醒成員"
      submitLabel="寄出"
      onSubmit={(data) =>
        report(
          remind({
            tripId,
            userId,
            message: String(data.get("message") ?? ""),
          }),
          "已排入寄送"
        )
      }
    >
      <FormField label="訊息" required>
        <Textarea name="message" rows={5} maxLength={1000} />
      </FormField>
    </FormDialog>
  )
}
