import { ExternalLinkIcon, MapPinIcon } from "lucide-react"

import { cn } from "@/lib/utils"

// A place inside a chat message, in the same frame as a task: the map, then
// its name, which opens it in the map app. The map keeps its room while it
// loads, so the messages around it never move; without one (the link has no
// single place) only the name line is left.
// Google shows a business's card (name, address, rating) only in a frame of
// about 400 by 300 or more. On a phone the card is narrower, so the frame is
// drawn larger and scaled down to it.
function MapCard({
  label,
  href,
  app,
  src,
  loading = false,
  className,
}: {
  /** The place's name, or its coordinates. */
  label: string
  href: string
  /** The map app the link opens, by its name in Chinese. */
  app: string
  /** The map to frame. */
  src?: string
  /** The map is on its way. */
  loading?: boolean
  className?: string
}) {
  return (
    <div
      data-slot="map-card"
      className={cn(
        "@container mt-1 flex max-w-md flex-col overflow-hidden rounded-control border border-border",
        className
      )}
    >
      {(src || loading) && (
        <div
          className={cn(
            "relative aspect-4/3 overflow-hidden bg-muted",
            loading && "animate-pulse"
          )}
        >
          {src && (
            // Scripts and new tabs only: the frame may not move this page away.
            <iframe
              src={src}
              title={`${label}的地圖`}
              loading="lazy"
              referrerPolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
              className="absolute top-0 left-0 size-full origin-top-left @max-sm:h-5/3 @max-sm:w-5/3 @max-sm:scale-60"
            />
          )}
        </div>
      )}
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        aria-label={`${label}，在 ${app} 開啟`}
        className="flex min-h-10 items-center gap-2 px-4 py-2 font-medium hover:bg-muted focus-visible:bg-muted [&_svg]:size-4 [&_svg]:shrink-0"
      >
        <MapPinIcon aria-hidden />
        <span className="min-w-0 truncate">{label}</span>
        <ExternalLinkIcon
          aria-hidden
          className="ml-auto text-muted-foreground"
        />
      </a>
    </div>
  )
}

export { MapCard }
