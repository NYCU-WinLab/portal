"use client"

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Toaster as Sonner, type ToasterProps } from "sonner"

import { floatingClassName } from "@/lib/floating"
import { cn } from "@/lib/utils"

// Unstyled sonner, styled with the tokens only: the floating surface, with
// the action button 4px inside it like a row in a menu.
const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      // Above a dock (app-shell) and clear of the chat bubble when the page
      // has them.
      offset={{
        bottom: "var(--toast-bottom, calc(1.5rem + var(--dock, 0px)))",
        right: "var(--toast-right, 1.5rem)",
      }}
      mobileOffset={{ bottom: "calc(1rem + var(--dock, 0px))" }}
      icons={{
        success: <CircleCheckIcon className="size-4 text-success" />,
        info: <InfoIcon className="size-4 text-muted-foreground" />,
        warning: <TriangleAlertIcon className="size-4 text-warning" />,
        error: <OctagonXIcon className="size-4 text-destructive" />,
        loading: (
          <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
        ),
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: cn(floatingClassName, "flex w-full items-center gap-1"),
          icon: "flex size-10 shrink-0 items-center justify-center self-start",
          content: "flex flex-1 flex-col py-2 pr-3 first:pl-3",
          title: "font-medium",
          description: "text-muted-foreground",
          actionButton:
            "inline-flex h-10 shrink-0 items-center rounded-control bg-primary px-4 font-medium text-primary-foreground hover:bg-primary/90",
          cancelButton:
            "inline-flex h-10 shrink-0 items-center rounded-control border border-border px-4 font-medium hover:bg-muted",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
