"use client"

import { CheckIcon, PlayIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { loadPhotos } from "@/app/gallery/actions"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { MAX_REFS } from "@/lib/chat/refs"
import { cn } from "@/lib/utils"

type Found = NonNullable<Awaited<ReturnType<typeof loadPhotos>>["data"]>

/** Photos of the lab's album for a message, which sends their cards: the
 * files stay where they are. */
export function AlbumPicker({
  onSend,
  onClose,
}: {
  /** Whether they were sent; the picker closes then. */
  onSend: (ids: string[]) => Promise<boolean>
  onClose: () => void
}) {
  const [query, setQuery] = React.useState("")
  const [found, setFound] = React.useState<Found | null>(null)
  const [chosen, setChosen] = React.useState<string[]>([])
  const [busy, setBusy] = React.useState(false)
  // What is on screen answers this search; a later page of another is dropped.
  const latest = React.useRef(query)

  React.useEffect(() => {
    latest.current = query
    let live = true
    // A search waits for the member to stop typing.
    const timer = setTimeout(
      async () => {
        const { data, error } = await loadPhotos({
          query: query.trim() || undefined,
          offset: 0,
        })
        if (!live) return
        if (data) setFound(data)
        else toast.error(error)
      },
      query ? 250 : 0
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  async function more() {
    if (!found?.nextOffset || busy) return
    setBusy(true)
    const { data, error } = await loadPhotos({
      query: query.trim() || undefined,
      offset: found.nextOffset,
    })
    setBusy(false)
    if (latest.current !== query) return
    if (data) setFound({ ...data, photos: [...found.photos, ...data.photos] })
    else toast.error(error)
  }

  function toggle(id: string) {
    if (chosen.includes(id)) return setChosen(chosen.filter((c) => c !== id))
    if (chosen.length >= MAX_REFS)
      return void toast.error(`一則最多 ${MAX_REFS} 張`)
    setChosen([...chosen, id])
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent sheet className="md:h-144">
        <DialogHeader>
          <DialogTitle>從相簿選</DialogTitle>
        </DialogHeader>
        <Input
          type="search"
          placeholder="搜尋照片"
          aria-label="搜尋照片"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="-mx-1 min-h-40 flex-1 overflow-y-auto p-1">
          {found?.photos.length === 0 && (
            <p className="py-12 text-center text-muted-foreground">
              {query ? "找不到" : "還沒有照片"}
            </p>
          )}
          <div className="grid grid-cols-3 gap-2">
            {found?.photos.map((p) => {
              const on = chosen.includes(p.id)
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  aria-label={p.name}
                  onClick={() => toggle(p.id)}
                  className={cn(
                    "relative aspect-square overflow-hidden rounded-control bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    on && "ring-3 ring-primary"
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- served by /gallery/media behind the session */}
                  <img
                    src={`/gallery/media/${p.id}/thumb`}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                  {p.mediaType === "video" && (
                    <span className="absolute bottom-1 left-1 flex size-8 items-center justify-center rounded-full bg-background/80 [&_svg]:size-4">
                      <PlayIcon aria-hidden />
                    </span>
                  )}
                  {on && (
                    <span className="absolute top-1 right-1 flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground [&_svg]:size-4">
                      <CheckIcon aria-hidden />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          {found?.nextOffset && (
            <Button
              variant="ghost"
              className="mt-2 w-full"
              disabled={busy}
              onClick={() => void more()}
            >
              更多
            </Button>
          )}
        </div>
        <DialogFooter>
          <Button
            disabled={!chosen.length || busy}
            onClick={async () => {
              setBusy(true)
              if (await onSend(chosen)) onClose()
              else setBusy(false)
            }}
          >
            傳送{chosen.length > 0 && ` ${chosen.length} 張`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
