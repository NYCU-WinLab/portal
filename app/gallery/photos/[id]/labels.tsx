"use client"

import * as React from "react"
import { toast } from "sonner"

import { FormDialog, FormField } from "@/components/form-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

import { labelHistory, restoreLabels, saveLabels } from "../../actions"

type Revision = {
  id: string
  description: string | null
  tags: string[]
  editedAt: Date
  editedBy: { id: string; name: string } | null
}

const when = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

/** Tags typed as one line, split on commas, the Chinese comma or spaces. */
const splitTags = (text: string) =>
  text
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)

// What the photo is about: the words members wrote, or else the ones the
// model wrote, in a quieter colour. Any member can change them; the old
// version stays in the history.
export function Labels({
  photo,
}: {
  photo: {
    id: string
    description: string | null
    tags: string[]
    autoDescription: string | null
    autoTags: string[]
  }
}) {
  const [dialog, setDialog] = React.useState<"edit" | "history" | null>(null)
  const [history, setHistory] = React.useState<Revision[] | null>(null)
  const description = photo.description ?? photo.autoDescription
  const autoTags = photo.autoTags.filter((t) => !photo.tags.includes(t))

  const openHistory = async () => {
    setDialog("history")
    setHistory(null)
    const result = await labelHistory({ id: photo.id })
    if (result.error !== undefined) toast.error(result.error)
    else setHistory(result.data.revisions)
  }

  return (
    <div className="flex flex-col gap-3">
      {description && (
        <p className={photo.description ? "" : "text-muted-foreground"}>
          {description}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {photo.tags.map((tag) => (
          <Badge key={tag} variant="muted">
            {tag}
          </Badge>
        ))}
        {autoTags.map((tag) => (
          <Badge key={tag} variant="outline" className="text-muted-foreground">
            {tag}
          </Badge>
        ))}
        <Button variant="ghost" onClick={() => setDialog("edit")}>
          編輯描述
        </Button>
        <Button variant="ghost" onClick={openHistory}>
          修改紀錄
        </Button>
      </div>

      <FormDialog
        open={dialog === "edit"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="編輯描述"
        submitLabel="儲存"
        onSubmit={async (data) => {
          const result = await saveLabels({
            id: photo.id,
            description: String(data.get("description") ?? ""),
            tags: splitTags(String(data.get("tags") ?? "")),
          })
          if (result.error !== undefined) {
            toast.error(result.error)
            throw new Error(result.error)
          }
          toast.success("已儲存")
        }}
      >
        <FormField label="描述">
          <Textarea
            name="description"
            rows={3}
            maxLength={500}
            defaultValue={photo.description ?? photo.autoDescription ?? ""}
          />
        </FormField>
        <FormField label="標籤">
          <Input
            name="tags"
            placeholder="烤肉，海邊"
            defaultValue={(photo.tags.length
              ? photo.tags
              : photo.autoTags
            ).join("，")}
          />
        </FormField>
      </FormDialog>

      <Dialog
        open={dialog === "history"}
        onOpenChange={(open) => !open && setDialog(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>修改紀錄</DialogTitle>
          </DialogHeader>
          {history === null ? (
            <p className="text-muted-foreground">載入中</p>
          ) : history.length === 0 ? (
            <p className="text-muted-foreground">還沒有人改過</p>
          ) : (
            <ul className="flex max-h-96 flex-col overflow-y-auto">
              {history.map((rev) => (
                <li
                  key={rev.id}
                  className="flex items-start gap-3 border-b border-border py-3 last:border-0"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-muted-foreground">
                      {rev.editedBy?.name ?? "原本"}，
                      {when.format(new Date(rev.editedAt))}
                    </span>
                    <span className="break-words">
                      {rev.description || "沒有描述"}
                    </span>
                    {rev.tags.length > 0 && (
                      <span className="text-muted-foreground">
                        {rev.tags.join("，")}
                      </span>
                    )}
                  </div>
                  <Button
                    variant="outline"

                    onClick={async () => {
                      const result = await restoreLabels({ revisionId: rev.id })
                      if (result.error !== undefined) toast.error(result.error)
                      else {
                        toast.success("已還原")
                        setDialog(null)
                      }
                    }}
                  >
                    還原
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
