"use client"

import * as React from "react"
import { EllipsisIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

// The actions of a row about something the member owns (a device, an agent,
// a key), behind one button at the row's end. Children are
// DropdownMenuItems; what removes or stops the thing comes last, after a
// DropdownMenuSeparator, names the thing ("Remove this device's notifications") and opens a
// confirm-dialog.
function RowMenu({
  label,
  children,
}: {
  /** Whose actions these are, for screen readers: the row's name. */
  label: string
  children: React.ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            data-slot="row-menu"
            aria-label={`${label}的動作`}
          />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export { RowMenu }
