"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-transparent backdrop-blur-md duration-overlay data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

// A phone's keyboard shrinks what can be seen (the visual viewport) but not
// the page the dialog is fixed to, and the browser scrolls to the focused
// field, so a dialog centered on the page slides off the top. This keeps
// it centered in what can be seen and no taller than it; without a
// keyboard that is the same as the page's center. A sheet on a narrow
// screen fills what can be seen from 48px below its top instead.
function followVisualViewport(element: HTMLElement | null, sheet = false) {
  const view = typeof window === "undefined" ? null : window.visualViewport
  if (!element || !view) return
  const narrow = window.matchMedia("(width < 48rem)")
  const place = () => {
    if (sheet && narrow.matches) {
      element.style.setProperty("top", `${view.offsetTop + 48}px`)
      element.style.setProperty("height", `${view.height - 48}px`)
      element.style.setProperty("max-height", `${view.height - 48}px`)
      return
    }
    element.style.removeProperty("height")
    element.style.setProperty("top", `${view.offsetTop + view.height / 2}px`)
    element.style.setProperty("max-height", `${view.height - 32}px`)
  }
  place()
  view.addEventListener("resize", place)
  view.addEventListener("scroll", place)
  narrow.addEventListener("change", place)
  return () => {
    view.removeEventListener("resize", place)
    view.removeEventListener("scroll", place)
    narrow.removeEventListener("change", place)
  }
}

// Two widths replace the per-page pixel width overrides apps used before.
const dialogContentVariants = cva(
  "fixed inset-x-4 top-1/2 z-50 mx-auto flex max-h-11/12 -translate-y-1/2 flex-col gap-6 overflow-y-auto rounded-surface border border-border bg-overlay p-6 text-body text-foreground shadow-lg backdrop-blur-md duration-overlay outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
  {
    variants: {
      size: {
        default: "max-w-lg",
        wide: "max-w-2xl",
      },
      // A list to pick from: a sheet from the bottom on a phone, full
      // height (placed by followVisualViewport), centered elsewhere.
      sheet: {
        true: "max-md:inset-x-0 max-md:max-w-none max-md:translate-y-0 max-md:data-open:zoom-in-100 max-md:data-open:slide-in-from-bottom-8",
        false: "",
      },
    },
    defaultVariants: {
      size: "default",
      sheet: false,
    },
  }
)

function DialogContent({
  className,
  children,
  size,
  sheet,
  showCloseButton = true,
  ref,
  ...props
}: DialogPrimitive.Popup.Props &
  VariantProps<typeof dialogContentVariants> & {
    showCloseButton?: boolean
  }) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(dialogContentVariants({ size, sheet }), className)}
        ref={(element: HTMLDivElement | null) => {
          if (typeof ref === "function") ref(element)
          else if (ref) ref.current = element
          return followVisualViewport(element, !!sheet)
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                size="icon"
                className="absolute top-6 right-6"
              />
            }
          >
            <XIcon />
            <span className="sr-only">關閉</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 pr-12", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-3 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("font-heading text-title font-medium", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-body text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
