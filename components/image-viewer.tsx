"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"

// One picture over the whole screen. The name and the close button have a row above it,
// the actions a row below it; the picture takes what is left between them,
// whole, and never larger than it is. So a tall screenshot covers no button
// and pushes none away. Beside the picture closes it, like outside a dialog.
function ImageViewer({
  open,
  onOpenChange,
  src,
  alt,
  actions,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  src?: string
  /** The name of the file: the title, and what a screen reader says. */
  alt: string
  /** Buttons on the right, such as a download. */
  actions?: React.ReactNode
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup
          data-slot="image-viewer"
          className="fixed inset-0 isolate z-50 flex h-dvh flex-col bg-background text-body text-foreground duration-overlay outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        >
          <header className="flex shrink-0 items-center gap-4 px-4 py-2">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate font-medium">
              {alt}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              render={<Button variant="ghost" size="icon" aria-label="關閉" />}
            >
              <XIcon />
            </DialogPrimitive.Close>
          </header>
          <div
            data-slot="image-viewer-stage"
            className="relative mx-4 min-h-0 flex-1"
            onClick={(event) =>
              event.target === event.currentTarget && onOpenChange(false)
            }
          >
            {src && (
              // eslint-disable-next-line @next/next/no-img-element -- any source, at its own size
              <img
                src={src}
                alt={alt}
                className="absolute inset-0 m-auto h-auto max-h-full w-auto max-w-full rounded-control"
              />
            )}
          </div>
          <footer className="flex min-h-14 shrink-0 items-center justify-end gap-2 px-4 py-2">
            {actions}
          </footer>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export { ImageViewer }
