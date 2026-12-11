"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { categories } from "@/lib/wiki/pages"

import { savePageAction } from "./actions"

const items = categories.map((c) => ({ value: c.key, label: c.label }))

// The page as Markdown, with its few fields. Saving makes it live at once
// and keeps the old text as a revision.
export function Editor({
  page,
}: {
  page: {
    path: string
    category: string
    title: string
    summary: string
    body: string
    revision?: number
  }
}) {
  const [category, setCategory] = React.useState(page.category)
  const [verified, setVerified] = React.useState(false)
  const [pending, start] = React.useTransition()
  const isNew = !page.revision

  return (
    <form
      className="flex flex-col gap-6"
      action={(form) =>
        start(async () => {
          const { error } = await savePageAction({
            path: String(form.get("path") ?? page.path),
            category,
            title: String(form.get("title")),
            summary: String(form.get("summary")),
            body: String(form.get("body")),
            reason: String(form.get("reason")),
            baseRevision: page.revision,
            verified,
          })
          if (error) toast.error(error)
        })
      }
    >
      <div className="grid gap-6 sm:grid-cols-3">
        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="title">標題</Label>
          <Input id="title" name="title" defaultValue={page.title} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label>分類</Label>
          <Select
            value={category}
            onValueChange={(v) => setCategory(String(v))}
            items={items}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {isNew && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="path">網址（/wiki/ 之後）</Label>
          <Input id="path" name="path" defaultValue={page.path} required />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="summary">一句話摘要（搜尋結果與 agent 看得到）</Label>
        <Input id="summary" name="summary" defaultValue={page.summary} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="body">內容（Markdown）</Label>
        <Textarea
          id="body"
          name="body"
          defaultValue={page.body}
          className="min-h-96 font-mono"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="reason">這次改了什麼</Label>
        <Input id="reason" name="reason" />
      </div>
      <div className="flex items-center gap-3">
        <Switch
          id="verified"
          checked={verified}
          onCheckedChange={setVerified}
        />
        <Label htmlFor="verified">我照著做過一遍，內容是對的</Label>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "存檔中…" : "存檔"}
        </Button>
      </div>
    </form>
  )
}
