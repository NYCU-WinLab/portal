"use client"

import { PlayIcon, PlusIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import {
  loadMeme,
  loadMemes,
  removeMeme,
  saveMeme,
} from "@/app/gallery/actions"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { FormDialog, FormField } from "@/components/form-dialog"
import { MemeMedia } from "@/components/meme-media"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

type Page = NonNullable<Awaited<ReturnType<typeof loadMemes>>["data"]>
type Meme = Page["memes"][number]
type Detail = NonNullable<Awaited<ReturnType<typeof loadMeme>>["data"]>

// Search and add on one line, then every meme as a tile. A tile opens the
// meme as it plays in chat, with who added it and where it came from.
export function MemeGrid({
  memes: first,
  offset: firstOffset,
  open: openId,
}: {
  memes: Meme[]
  offset: number | null
  open: string | null
}) {
  const router = useRouter()
  const [query, setQuery] = React.useState("")
  // Without a query: the server's first page, then pages loaded below it.
  // With one: what the search found.
  const [older, setOlder] = React.useState<Page | null>(null)
  const [found, setFound] = React.useState<Page | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [adding, setAdding] = React.useState(false)
  const [open, setOpen] = React.useState<string | null>(openId)
  const latest = React.useRef(query)
  const page: Page = query
    ? (found ?? { memes: [], nextOffset: null })
    : older
      ? { memes: [...first, ...older.memes], nextOffset: older.nextOffset }
      : { memes: first, nextOffset: firstOffset }

  React.useEffect(() => {
    latest.current = query
    if (!query) return
    let live = true
    const timer = setTimeout(async () => {
      const { data, error } = await loadMemes({ query: query.trim() })
      if (!live) return
      if (data) setFound(data)
      else toast.error(error)
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  async function more() {
    if (!page.nextOffset || busy) return
    setBusy(true)
    const { data, error } = await loadMemes({
      query: query.trim() || undefined,
      offset: page.nextOffset,
    })
    setBusy(false)
    if (latest.current !== query) return
    if (!data) return void toast.error(error)
    const { nextOffset } = data
    if (query) setFound({ memes: [...page.memes, ...data.memes], nextOffset })
    else
      setOlder({ memes: [...(older?.memes ?? []), ...data.memes], nextOffset })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <Input
          type="search"
          placeholder="搜尋梗圖"
          aria-label="搜尋梗圖"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="flex-1 md:max-w-80"
        />
        <Button className="ml-auto" onClick={() => setAdding(true)}>
          <PlusIcon aria-hidden />
          新增
        </Button>
      </div>
      {page.memes.length === 0 ? (
        <EmptyState
          noun="梗圖"
          query={query || undefined}
          onClearQuery={() => setQuery("")}
        />
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
          {page.memes.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-label={m.name}
              onClick={() => setOpen(m.id)}
              className="relative aspect-square overflow-hidden rounded-control bg-muted outline-none hover:opacity-80 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- served by /gallery/memes/media behind the session */}
              <img
                src={`/gallery/memes/media/${m.id}/thumb`}
                alt=""
                loading="lazy"
                className="size-full object-cover"
              />
              {m.mediaType === "video" && (
                <span className="absolute bottom-1 left-1 flex size-6 items-center justify-center rounded-full bg-background/80 [&_svg]:size-3">
                  <PlayIcon aria-hidden />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {page.nextOffset && (
        <Button variant="ghost" disabled={busy} onClick={() => void more()}>
          更多
        </Button>
      )}
      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title="新增梗圖"
        submitLabel="新增"
        onSubmit={async (data) => {
          const result = await saveMeme(data)
          if (result.error) {
            toast.error(result.error)
            throw new Error(result.error)
          }
          setQuery("")
          setOlder(null)
          router.refresh()
        }}
      >
        <FormField label="圖片、GIF 或 30 秒內的短片" required>
          <Input name="file" type="file" accept="image/*,video/*" />
        </FormField>
        <FormField label="名稱">
          <Input name="name" maxLength={200} />
        </FormField>
        <FormField label="來源網址">
          <Input name="source_url" type="url" maxLength={2000} />
        </FormField>
      </FormDialog>
      {open && (
        <MemeDialog
          id={open}
          onClose={() => {
            setOpen(null)
            if (openId) router.replace("/gallery/memes", { scroll: false })
          }}
        />
      )}
    </div>
  )
}

function MemeDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter()
  const [meme, setMeme] = React.useState<Detail | null>(null)
  const [removing, setRemoving] = React.useState(false)

  React.useEffect(() => {
    let live = true
    void loadMeme({ id }).then(({ data, error }) => {
      if (!live) return
      if (data) setMeme(data)
      else {
        toast.error(error)
        onClose()
      }
    })
    return () => {
      live = false
    }
  }, [id, onClose])

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{meme?.name ?? "梗圖"}</DialogTitle>
        </DialogHeader>
        {meme && (
          <>
            <div className="flex justify-center">
              <MemeMedia
                id={meme.id}
                media={meme.mediaType === "video" ? "video" : "image"}
                width={meme.width}
                height={meme.height}
                title={meme.name}
                className="max-h-96 w-auto rounded-control"
              />
            </div>
            <p className="text-muted-foreground">
              {meme.uploaderName ?? "已離開的成員"}新增
              {meme.sourceUrl && (
                <>
                  ，
                  <a
                    href={meme.sourceUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-primary hover:underline"
                  >
                    來源
                  </a>
                </>
              )}
            </p>
            {meme.canRemove && (
              <DialogFooter>
                <Button variant="outline" onClick={() => setRemoving(true)}>
                  刪除
                </Button>
              </DialogFooter>
            )}
            <ConfirmDialog
              open={removing}
              onOpenChange={setRemoving}
              title={`刪除「${meme.name}」？`}
              confirmLabel="刪除"
              onConfirm={async () => {
                const { error } = await removeMeme({ id: meme.id })
                if (error) {
                  toast.error(error)
                  throw new Error(error)
                }
                onClose()
                router.refresh()
              }}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
