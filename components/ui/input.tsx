import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "@/lib/utils"

// iOS Safari gives date and time inputs a minimum width from the widest
// date and forces content-box, so with width: 100% and padding they stick
// out of a dialog (WebKit bug 301648, still on iOS 26.5). appearance: none
// skips that step; the value stays left-aligned like other fields, and flex
// keeps it in the middle of the box (block puts it at the top in Safari).
const temporal = new Set(["date", "time", "datetime-local", "month", "week"])

// Same height and radius as Button so they line up in a row.
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-control border border-input bg-transparent px-3 text-body transition-colors duration-state outline-none file:h-full file:border-0 file:bg-transparent file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30",
        type &&
          temporal.has(type) &&
          "flex max-w-full appearance-none items-center text-left [&::-webkit-date-and-time-value]:m-0 [&::-webkit-date-and-time-value]:text-left",
        className
      )}
      {...props}
    />
  )
}

export { Input }
