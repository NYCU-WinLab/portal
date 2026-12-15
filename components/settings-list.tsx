"use client"

import * as React from "react"

import { cn } from "@/lib/utils"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"

type RowProps = {
  /** An icon or an avatar, for a thing the member owns. Give it to every
   * row of a group or to none. */
  icon?: React.ReactNode
  label: string
  /** A state that only some rows have, such as Disabled: a Badge. */
  badge?: React.ReactNode
  /** A fact about the thing: a handle, when it was last used. Never an
   * explanation of the setting; the label says what it does. */
  note?: React.ReactNode
  /** A short fact before the control: a date, a Badge. */
  value?: React.ReactNode
  /** The one control: a Switch, a Select, a RowMenu or a Button. */
  children?: React.ReactNode
}

// The inside of every row: the name on the left, one control at the end.
// It never wraps. A name that does not fit is cut; the full one is its
// title, and belongs in what the row opens.
function RowBody({
  icon,
  label,
  badge,
  note,
  value,
  children,
  strong,
}: RowProps & { strong?: boolean }) {
  return (
    <>
      {icon && (
        <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-5">
          {icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-3">
          <span
            title={label}
            className={cn("truncate", strong && "font-medium")}
          >
            {label}
          </span>
          {badge}
        </span>
        {note && <span className="truncate text-muted-foreground">{note}</span>}
      </span>
      {value && (
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {value}
        </span>
      )}
      {children && (
        <span className="flex shrink-0 items-center">{children}</span>
      )}
    </>
  )
}

const rowClassName =
  "flex min-h-14 items-center gap-4 border-b border-border py-2"

/** Rows of settings, with a quiet title when the page has more than one
 * group. */
function SettingsGroup({
  title,
  action,
  head,
  className,
  children,
}: {
  title?: string
  /** At the end of the title: one icon button, such as Block member. */
  action?: React.ReactNode
  /** Instead of a title, the thing the rows belong to: a SettingsHead. */
  head?: React.ReactNode
  className?: string
  children?: React.ReactNode
}) {
  const id = React.useId()
  return (
    <div
      data-slot="settings-group"
      className={cn("flex min-w-0 flex-col", className)}
    >
      {title && (
        <div className="flex h-10 items-center justify-between gap-4">
          <h3
            id={id}
            className="min-w-0 truncate font-medium text-muted-foreground"
          >
            {title}
          </h3>
          {action}
        </div>
      )}
      {head}
      {children && (
        <ul
          aria-labelledby={title ? id : undefined}
          className="flex stagger-rise flex-col"
        >
          {children}
        </ul>
      )}
    </div>
  )
}

/** The thing a group's rows belong to, such as an agent above its keys. */
function SettingsHead(props: RowProps) {
  return (
    <div
      data-slot="settings-row"
      className="flex min-h-14 items-center gap-4 py-2"
    >
      <RowBody {...props} strong />
    </div>
  )
}

/** A thing the member owns, or a setting whose control is none of the ones
 * below. */
function SettingsRow(props: RowProps) {
  return (
    <li data-slot="settings-row" className={rowClassName}>
      <RowBody {...props} />
    </li>
  )
}

/** On or off. It saves itself; the whole row is the target. */
function SettingsSwitch({
  label,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const id = React.useId()
  return (
    <li>
      <label htmlFor={id} data-slot="settings-row" className={rowClassName}>
        <RowBody label={label}>
          <Switch
            id={id}
            checked={checked}
            disabled={disabled}
            onCheckedChange={(next) => onCheckedChange(next)}
          />
        </RowBody>
      </label>
    </li>
  )
}

/** One of a few. It saves itself. Every select on the page has this width. */
function SettingsSelect({
  label,
  value,
  items,
  disabled,
  onValueChange,
}: {
  label: string
  value: string
  items: { value: string; label: string }[]
  disabled?: boolean
  onValueChange: (value: string) => void
}) {
  return (
    <SettingsRow label={label}>
      <span className="w-32 md:w-40">
        <Select
          value={value}
          items={items}
          disabled={disabled}
          onValueChange={(next) => next !== null && onValueChange(next)}
        >
          <SelectTrigger aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </span>
    </SettingsRow>
  )
}

export {
  SettingsGroup,
  SettingsHead,
  SettingsRow,
  SettingsSelect,
  SettingsSwitch,
}
