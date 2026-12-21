"use client"

import * as React from "react"
import { ArrowLeftIcon } from "lucide-react"
import { toast } from "sonner"

import { browse, type Place } from "@/app/cloud/actions"
import { FileList, FileRow } from "@/components/file-list"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

type Found = NonNullable<Awaited<ReturnType<typeof browse>>["result"]>
export type CloudFile = { id: string; name: string; bytes: number }

/** Files from the member's cloud, for a message: the newest first, a folder
 * opens on a press, a file is chosen by one. */
export function CloudPicker({
  max,
  maxBytes,
  onPick,
  onClose,
}: {
  /** How many more the message takes, and how large each may be. */
  max: number
  maxBytes: number
  onPick: (files: CloudFile[]) => void
  onClose: () => void
}) {
  const [place, setPlace] = React.useState<Place>("recent")
  const [folder, setFolder] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState("")
  const [found, setFound] = React.useState<Found | null>(null)
  const [chosen, setChosen] = React.useState<CloudFile[]>([])

  React.useEffect(() => {
    let live = true
    // A search waits for the member to stop typing.
    const timer = setTimeout(
      async () => {
        const { result, error } = await browse({ place, folder, query })
        if (!live) return
        if (result) setFound(result)
        else toast.error(error)
      },
      query ? 250 : 0
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [place, folder, query])

  function toggle(file: CloudFile) {
    if (chosen.some((c) => c.id === file.id))
      return setChosen(chosen.filter((c) => c.id !== file.id))
    if (file.bytes > maxBytes)
      return void toast.error(
        `超過 ${maxBytes / 1024 / 1024} MB，請改用連結分享`
      )
    if (chosen.length >= max) return void toast.error(`最多再加 ${max} 個檔案`)
    setChosen([...chosen, file])
  }

  const upName = found?.upName ?? (place === "shared" ? "共用" : "我的檔案")

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent sheet className="md:h-144">
        <DialogHeader>
          <DialogTitle>從雲端選檔案</DialogTitle>
        </DialogHeader>
        <Input
          type="search"
          placeholder="搜尋檔案"
          aria-label="搜尋檔案"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {!query && (
          <Tabs
            value={place}
            onValueChange={(next) => {
              setPlace(next as Place)
              setFolder(null)
            }}
          >
            <TabsList>
              <TabsTrigger value="recent">最近</TabsTrigger>
              <TabsTrigger value="mine">我的檔案</TabsTrigger>
              <TabsTrigger value="shared">共用</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {!query && folder && found?.here && (
          <div className="flex min-h-10 items-center gap-2">
            <Button
              variant="ghost"
              aria-label={`回到${upName}`}
              className="-ml-4 min-w-0 shrink font-normal text-muted-foreground"
              onClick={() => setFolder(found.up)}
            >
              <ArrowLeftIcon />
              <span className="max-w-28 truncate">{upName}</span>
            </Button>
            <span className="truncate font-medium">{found.here}</span>
          </div>
        )}
        <div className="-mx-1 min-h-40 flex-1 overflow-y-auto px-1">
          {found?.rows.length === 0 && (
            <p className="py-12 text-center text-muted-foreground">
              {query ? "找不到" : "還沒有檔案"}
            </p>
          )}
          <FileList>
            {found?.rows.map((r) => (
              <FileRow
                key={r.id}
                name={r.name}
                size={r.size}
                excerpt={r.excerpt ?? undefined}
                time={r.kind === "folder" ? undefined : r.time}
                {...(r.kind === "folder"
                  ? {
                      folder: true,
                      onPress: () => {
                        if (place === "recent") setPlace("mine")
                        setQuery("")
                        setFolder(r.id)
                      },
                    }
                  : {
                      checked: chosen.some((c) => c.id === r.id),
                      onPress: () =>
                        toggle({ id: r.id, name: r.name, bytes: r.bytes }),
                    })}
              />
            ))}
          </FileList>
        </div>
        <DialogFooter>
          <Button
            disabled={!chosen.length}
            onClick={() => {
              onPick(chosen)
              onClose()
            }}
          >
            附加{chosen.length > 0 && ` ${chosen.length} 個檔案`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
