"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { DownloadIcon, XIcon } from "lucide-react"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { floatingClassName } from "@/lib/floating"
import { cn } from "@/lib/utils"

type ViewedImage = {
  src: string
  /** Its name: for a screen reader and the saved file, never on screen. */
  alt: string
  /** Where the original is saved from; none hides the button. */
  download?: string
}

const SWIPE = 64

const button =
  "flex size-10 items-center justify-center rounded-control transition-colors duration-state outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4"

// A lightbox: the picture on the dimmed page, whole, with a margin, never
// larger than it is, and one bar at the top right: download, then close.
// Beside the picture, Escape or a swipe down closes too. With several, a
// swipe, the arrow keys or a press on the picture goes on. Removing one is
// where it was opened.
function ImageViewer({
  images,
  index,
  onIndexChange,
}: {
  images: ViewedImage[]
  /** Which one is open; null is closed. */
  index: number | null
  onIndexChange: (index: number | null) => void
}) {
  // The last picture stays while the viewer fades out.
  const [last, setLast] = React.useState(0)
  if (index !== null && index !== last) setLast(index)
  const image = images[index ?? last]
  const several = images.length > 1
  const go = (step: number) => {
    const next = (index ?? 0) + step
    if (next >= 0 && next < images.length) onIndexChange(next)
  }

  const popup = React.useRef<HTMLDivElement>(null)
  const beside = (event: React.MouseEvent) =>
    event.target === event.currentTarget && onIndexChange(null)

  // The picture moves with the finger, set straight on the element.
  const picture = React.useRef<HTMLImageElement>(null)
  const from = React.useRef<{ x: number; y: number } | null>(null)
  const drag = (x: number, y: number) =>
    picture.current?.style.setProperty("translate", `${x}px ${y}px`)
  const moved = (event: React.TouchEvent) => {
    const touch = event.changedTouches[0]
    const start = from.current!
    const x = touch.clientX - start.x
    const y = touch.clientY - start.y
    return Math.abs(x) > Math.abs(y)
      ? { x: several ? x : 0, y: 0 }
      : { x: 0, y: Math.max(0, y) }
  }

  return (
    <DialogPrimitive.Root
      open={index !== null}
      onOpenChange={(open) => !open && onIndexChange(null)}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-foreground/50 backdrop-blur-md duration-overlay dark:bg-background/80 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup
          ref={popup}
          initialFocus={popup}
          data-slot="image-viewer"
          className="fixed inset-0 z-50 flex touch-pinch-zoom flex-col gap-2 pt-edge-top pr-edge-right pb-edge pl-4 duration-overlay outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") go(-1)
            if (event.key === "ArrowRight") go(1)
          }}
          onClick={beside}
          onTouchStart={(event) => {
            // Two fingers, or a page already zoomed in, belong to the browser.
            const zoomed = (window.visualViewport?.scale ?? 1) > 1.01
            const touch = event.touches[0]
            from.current =
              event.touches.length === 1 && !zoomed
                ? { x: touch.clientX, y: touch.clientY }
                : null
            if (!from.current) drag(0, 0)
          }}
          onTouchMove={(event) => {
            if (!from.current) return
            const { x, y } = moved(event)
            drag(x, y)
          }}
          onTouchEnd={(event) => {
            if (!from.current) return
            const { x, y } = moved(event)
            from.current = null
            if (y > SWIPE) return onIndexChange(null)
            drag(0, 0)
            if (Math.abs(x) > SWIPE) go(x < 0 ? 1 : -1)
          }}
          onTouchCancel={() => {
            from.current = null
            drag(0, 0)
          }}
        >
          <DialogPrimitive.Title className="sr-only">
            {image?.alt}
          </DialogPrimitive.Title>
          <div className={cn(floatingClassName, "flex shrink-0 self-end")}>
            {image?.download && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <a
                      href={image.download}
                      download={image.alt}
                      aria-label="下載原圖"
                      className={button}
                    />
                  }
                >
                  <DownloadIcon />
                </TooltipTrigger>
                <TooltipContent>下載原圖</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <DialogPrimitive.Close aria-label="關閉" className={button} />
                }
              >
                <XIcon />
              </TooltipTrigger>
              <TooltipContent>關閉</TooltipContent>
            </Tooltip>
          </div>
          <div className="relative min-h-0 flex-1" onClick={beside}>
            {image && (
              // eslint-disable-next-line @next/next/no-img-element -- any source, at its own size
              <img
                ref={picture}
                key={image.src}
                src={image.src}
                alt={image.alt}
                draggable={false}
                onClick={() =>
                  several && go(index === images.length - 1 ? -index : 1)
                }
                className="absolute inset-0 m-auto h-auto max-h-full w-auto max-w-full rounded-control"
              />
            )}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export { ImageViewer, type ViewedImage }
