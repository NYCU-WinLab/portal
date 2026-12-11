"use client"

import { CheckIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { PhotoCard, type GridPhoto } from "@/app/gallery/photo-grid"

import { loadPhotos, tagPhotos } from "./actions"

// Column count by width, as Tailwind's sm and lg breakpoints would.
function columnsFor(width: number) {
  return width >= 1024 ? 4 : width >= 640 ? 3 : 2
}

function subscribe(onChange: () => void) {
  window.addEventListener("resize", onChange)
  return () => window.removeEventListener("resize", onChange)
}

// Masonry that keeps the wall's order: photos go left to right, each into
// the column that is shortest so far, so the newest sit along the top and a
// page loaded later only adds below. (CSS columns fill top to bottom and
// reshuffle everything when more arrive.)
export function PhotoWall({
  photos: first,
  filters,
  offset: firstOffset,
}: {
  photos: GridPhoto[]
  filters: Record<string, unknown>
  offset: number | null
}) {
  const [more, setMore] = React.useState<GridPhoto[]>([])
  // Picking cards to tag together, e.g. every photo of one event.
  const [picked, setPicked] = React.useState<Set<string> | null>(null)
  const [tag, setTag] = React.useState("")
  const toggle = (id: string) =>
    setPicked((set) => {
      const next = new Set(set)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const addTag = async () => {
    if (!picked?.size || !tag.trim()) return
    const result = await tagPhotos({ ids: [...picked], tag: tag.trim() })
    if (result.error !== undefined) {
      toast.error(result.error)
      return
    }
    toast.success(`${picked.size} 張加上「${result.data.tag}」`)
    setPicked(null)
    setTag("")
  }
  const [offset, setOffset] = React.useState(firstOffset)
  const loading = React.useRef(false)
  const sentinel = React.useRef<HTMLDivElement>(null)
  const columns = React.useSyncExternalStore(
    subscribe,
    () => columnsFor(window.innerWidth),
    () => 4
  )

  React.useEffect(() => {
    const node = sentinel.current
    if (!node || offset === null) return
    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting || loading.current) return
        loading.current = true
        const result = await loadPhotos({ ...filters, offset })
        loading.current = false
        if (result.error !== undefined) {
          toast.error(result.error)
          return
        }
        setMore((list) => [...list, ...result.data.photos])
        setOffset(result.data.nextOffset)
      },
      { rootMargin: "1200px" }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [filters, offset])

  const stacks = React.useMemo(() => {
    const all = [
      ...first,
      ...more.filter((p) => !first.some((f) => f.id === p.id)),
    ]
    const stacks = Array.from({ length: columns }, () => ({
      height: 0,
      photos: [] as GridPhoto[],
    }))
    for (const photo of all) {
      const shortest = stacks.reduce((a, b) => (b.height < a.height ? b : a))
      shortest.photos.push(photo)
      // Height in column widths, plus the caption line.
      shortest.height += photo.height / photo.width + 0.15
    }
    return stacks
  }, [first, more, columns])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {picked ? (
          <>
            <span className="mr-auto text-muted-foreground tabular-nums">
              已選 {picked.size} 張
            </span>
            <Input
              aria-label="標籤"
              placeholder="標籤"
              value={tag}
              maxLength={20}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) addTag()
              }}
              className="w-40"
            />
            <Button disabled={!picked.size || !tag.trim()} onClick={addTag}>
              加標籤
            </Button>
            <Button variant="ghost" onClick={() => setPicked(null)}>
              取消
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={() => setPicked(new Set())}>
            選取
          </Button>
        )}
      </div>
      <div className="flex items-start gap-4">
        {stacks.map((stack, i) => (
          <ul key={i} className="flex min-w-0 flex-1 flex-col gap-4">
            {stack.photos.map((photo) => (
              <li key={photo.id} className="relative">
                <PhotoCard photo={photo} />
                {picked && (
                  <button
                    type="button"
                    aria-label={photo.name}
                    aria-pressed={picked.has(photo.id)}
                    onClick={() => toggle(photo.id)}
                    className={cn(
                      "absolute inset-0 rounded-control outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      picked.has(photo.id) && "ring-3 ring-primary"
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-1 left-1 flex size-8 items-center justify-center rounded-full border-2 border-background bg-background/80 backdrop-blur-md",
                        picked.has(photo.id) &&
                          "bg-primary text-primary-foreground"
                      )}
                    >
                      {picked.has(photo.id) && <CheckIcon className="size-4" />}
                    </span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        ))}
      </div>
      {offset !== null && <div ref={sentinel} aria-hidden className="h-px" />}
    </div>
  )
}
