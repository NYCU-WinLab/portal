"use client"

import { SearchIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import {
  runInPlace,
  searchAction,
  type SearchResult,
} from "@/app/search/actions"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Markdown } from "@/components/markdown"
import { PhotoThumb, wikiHref } from "@/components/search-results"
import { Badge } from "@/components/ui/badge"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"

const OPEN = "portal:search"

/** Opens the palette from anywhere on the page, with a starting query. */
const openPalette = (query = "") =>
  window.dispatchEvent(new CustomEvent(OPEN, { detail: query }))

// The home page's search box. It is the palette's trigger, so the box and
// Ctrl K are one search; Enter alone goes to the full results page.
export function SearchBox({ defaultValue = "" }: { defaultValue?: string }) {
  return (
    <button
      type="button"
      onClick={() => openPalette(defaultValue)}
      className="flex h-12 w-full items-center gap-3 rounded-control border border-input px-4 text-left text-muted-foreground transition-colors duration-state hover:border-ring [&_svg]:size-4"
    >
      <SearchIcon aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {defaultValue || "搜尋動作、Wiki、公告、論文"}
      </span>
      <kbd className="hidden rounded-menu border border-border px-2 font-sans sm:inline">
        Ctrl K
      </kbd>
    </button>
  )
}

// Ctrl K (⌘K on a Mac) anywhere in the portal. Results arrive as the
// member types, grouped like /search: actions, wiki, photos, pages.
export function SearchPalette() {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [result, setResult] = React.useState<SearchResult | null>(null)
  const [confirm, setConfirm] = React.useState<
    SearchResult["actions"][number] | null
  >(null)

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setOpen((o) => !o)
      }
    }
    const onOpen = (event: Event) => {
      setQuery((event as CustomEvent<string>).detail)
      setOpen(true)
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener(OPEN, onOpen)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener(OPEN, onOpen)
    }
  }, [])

  React.useEffect(() => {
    const q = query.trim()
    if (!q) return
    let live = true
    const timer = setTimeout(async () => {
      const found = await searchAction(q).catch(() => null)
      if (live) setResult(found)
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }
  const shown = query.trim() ? result : null

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="gap-4 p-4">
          <DialogTitle className="sr-only">搜尋</DialogTitle>
          <Command shouldFilter={false}>
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder="搜尋動作、Wiki、公告、論文"
              onKeyDown={(event) => {
                const composing =
                  event.nativeEvent.isComposing || event.keyCode === 229
                const q = query.trim()
                if (event.key === "Enter" && !composing && event.metaKey && q)
                  go(`/search?q=${encodeURIComponent(q)}`)
              }}
            />
            <CommandList className="max-h-96">
              {shown && (
                <CommandEmpty>找不到符合「{query}」的結果</CommandEmpty>
              )}
              {shown && shown.actions.length > 0 && (
                <CommandGroup heading="動作">
                  {shown.actions.map((a) => (
                    <CommandItem
                      key={a.href + a.title}
                      value={`action ${a.title}`}
                      onSelect={() => (a.run ? setConfirm(a) : go(a.href))}
                    >
                      <span className="flex-1">{a.title}</span>
                      {a.run && (
                        <span className="text-muted-foreground">直接執行</span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {shown && shown.wiki.length > 0 && (
                <CommandGroup heading="Wiki">
                  {shown.wiki.map((hit) => (
                    <CommandItem
                      key={hit.path}
                      value={`wiki ${hit.path}`}
                      onSelect={() => go(wikiHref(hit))}
                      className="h-auto flex-col items-start gap-1 py-2"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{hit.title}</span>
                        {hit.section && (
                          <span className="text-muted-foreground">
                            › {hit.section.title}
                          </span>
                        )}
                        {hit.stale && <Badge variant="warning">待驗證</Badge>}
                      </span>
                      <span className="line-clamp-2 text-muted-foreground">
                        <Markdown inline>{hit.snippet}</Markdown>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {shown && shown.photos.length > 0 && (
                <CommandGroup heading="相簿">
                  {shown.photos.map((p) => (
                    <CommandItem
                      key={p.href}
                      value={`photo ${p.href}`}
                      onSelect={() => go(p.href)}
                      className="h-auto gap-3 py-2"
                    >
                      <PhotoThumb hit={p} />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{p.title}</span>
                        <span className="truncate text-muted-foreground">
                          {p.detail}
                        </span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {shown && shown.pages.length > 0 && (
                <CommandGroup heading="頁面">
                  {shown.pages.map((p) => (
                    <CommandItem
                      key={p.kind + p.title}
                      value={`page ${p.kind} ${p.title}`}
                      onSelect={() => go(p.href)}
                    >
                      <Badge variant="outline">{p.kind}</Badge>
                      <span className="truncate">{p.title}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`${confirm?.title ?? ""}？`}
        confirmLabel={confirm?.title ?? ""}
        variant="default"
        onConfirm={async () => {
          const { error } = await runInPlace(confirm!.run!)
          if (error) {
            toast.error(error)
            throw new Error(error)
          }
          toast.success("已完成")
          setConfirm(null)
          setOpen(false)
        }}
      />
    </>
  )
}
