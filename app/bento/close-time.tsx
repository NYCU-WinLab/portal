"use client"

import { DatePicker } from "@/components/date-picker"
import { FormField } from "@/components/form-dialog"
import { Input } from "@/components/ui/input"
import { closeTimeOf, taipeiParts } from "@/lib/bento"

// Until when members are asked to order: a day and a time, both optional.
export function CloseTimeFields({ closesAt }: { closesAt?: string | null }) {
  const was = closesAt ? taipeiParts(closesAt) : null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label="截止日期">
        <DatePicker
          name="closesDate"
          defaultValue={was?.date}
          disabledDays={{ before: new Date() }}
        />
      </FormField>
      <FormField label="截止時間">
        <Input name="closesTime" type="time" defaultValue={was?.time} />
      </FormField>
    </div>
  )
}

/** What CloseTimeFields posted, null when left empty. */
export const closeTimeFrom = (data: FormData) =>
  closeTimeOf(
    String(data.get("closesDate") ?? ""),
    String(data.get("closesTime") ?? "")
  )
