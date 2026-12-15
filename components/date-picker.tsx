"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { CalendarIcon } from "lucide-react"
import type { Matcher } from "react-day-picker"

import { fieldTriggerClassName } from "@/lib/field"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/** 2026-10-07: the value a form posts, in local time. */
function toDateString(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The local day of 2026-10-07; null for anything else. */
function fromDateString(day?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "")
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

type DatePickerProps = {
  /** Set it to control the date; without it the picker keeps its own. */
  value?: Date | null
  onValueChange?: (date: Date | null) => void
  /** The day it starts with when it keeps its own, as yyyy-mm-dd. */
  defaultValue?: string | null
  placeholder?: string
  /** Posts the date as yyyy-mm-dd under this name, for FormDialog. */
  name?: string
  /** A required date cannot be cleared. */
  required?: boolean
  /** Days that cannot be chosen, such as { before: new Date() }. */
  disabledDays?: Matcher | Matcher[]
  disabled?: boolean
  className?: string
  id?: string
  "aria-label"?: string
}

// A date field: closed it looks like every other field, open it is a
// calendar, and choosing a day closes it. The chosen day, or today, has the
// focus when it opens, so the arrow keys move from there.
function DatePicker({
  value: controlled,
  onValueChange,
  defaultValue,
  placeholder = "選擇日期",
  name,
  required,
  disabledDays,
  disabled,
  className,
  id,
  "aria-label": label,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false)
  const content = React.useRef<HTMLDivElement>(null)
  const [own, setOwn] = React.useState(() => fromDateString(defaultValue))
  const value = controlled === undefined ? own : controlled
  const shown = value
    ? `${value.getFullYear()} 年 ${value.getMonth() + 1} 月 ${value.getDate()} 日`
    : placeholder

  function choose(date: Date | null) {
    setOwn(date)
    onValueChange?.(date)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        disabled={disabled}
        aria-required={required}
        aria-label={label && `${label}：${shown}`}
        data-placeholder={value ? undefined : ""}
        className={cn(fieldTriggerClassName, "tabular-nums", className)}
      >
        <span className="flex-1 truncate text-left">{shown}</span>
        <CalendarIcon className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        className="w-auto"
        initialFocus={(by) =>
          by === "touch" ||
          (content.current?.querySelector<HTMLElement>(
            '[data-day][tabindex="0"]'
          ) ??
            true)
        }
      >
        <Calendar
          mode="single"
          required={required}
          selected={value ?? undefined}
          defaultMonth={value ?? undefined}
          disabled={disabledDays}
          onSelect={(date: Date | undefined) => choose(date ?? null)}
        />
        {value && !required && (
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => choose(null)}
          >
            清除
          </Button>
        )}
      </PopoverContent>
      {name && (
        <input
          type="hidden"
          name={name}
          value={value ? toDateString(value) : ""}
        />
      )}
    </Popover>
  )
}

export { DatePicker, fromDateString, toDateString }
