"use client"

import * as React from "react"
import { ArrowLeftIcon } from "lucide-react"
import { toast } from "sonner"

import { EmptyState } from "@/components/empty-state"
import { FileList, FileRow } from "@/components/file-list"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { report } from "@/lib/report"

import { folders, move } from "./actions"

type Here = NonNullable<Awaited<ReturnType<typeof folders>>["result"]>

/** Opens where the thing is now; a folder opens on a press, and the button
 * moves it to the one that is open. */
export function MoveDialog({
  id,
  name,
  from,
  onClose,
}: {
  id: string
  name: string
  from: string | null
  onClose: () => void
}) {
  const [at, setAt] = React.useState(from)
  const [here, setHere] = React.useState<Here | null>(null)
  const [pending, start] = React.useTransition()

  const open = React.useCallback(
    (folder: string | null) =>
      start(async () => {
        const { result, error } = await folders(folder)
        if (!result) return void toast.error(error)
        setAt(folder)
        setHere(result)
      }),
    []
  )
  React.useEffect(() => open(from), [open, from])

  // Someone else's files start at the folder they shared.
  const top = here && !here.own ? here.trail[0]?.id : null
  const up = here && at !== top && (here.trail.at(-2)?.id ?? null)
  const upName = here?.trail.at(-2)?.name ?? "我的檔案"
  const label = here?.trail.at(-1)?.name ?? "我的檔案"
  const others = here?.folders.filter((f) => f.id !== id) ?? []

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent sheet className="md:h-144">
        <DialogHeader>
          <DialogTitle>移動「{name}」</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-10 items-center gap-2">
          {here && at !== top && (
            <Button
              variant="ghost"
              aria-label={`回到${upName}`}
              className="-ml-4 min-w-0 shrink font-normal text-muted-foreground"
              disabled={pending}
              onClick={() => open(up || null)}
            >
              <ArrowLeftIcon />
              <span className="max-w-28 truncate">{upName}</span>
            </Button>
          )}
          <span className="truncate font-medium">{here && label}</span>
        </div>
        <div className="min-h-40 flex-1 overflow-y-auto">
          {here && others.length === 0 ? (
            <EmptyState noun="資料夾" />
          ) : (
            <FileList>
              {others.map((f) => (
                <FileRow
                  key={f.id}
                  folder
                  name={f.name}
                  onPress={() => open(f.id)}
                />
              ))}
            </FileList>
          )}
        </div>
        <DialogFooter>
          <Button
            disabled={pending || !here || at === from}
            onClick={() =>
              start(async () => {
                await report(move(id, at), `已移到「${label}」`).then(
                  onClose,
                  () => {}
                )
              })
            }
          >
            移到這裡
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
