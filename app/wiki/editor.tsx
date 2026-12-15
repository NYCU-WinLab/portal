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
import { Textarea } from "@/components/ui/textarea"
import { EmojiPicker } from "@/components/emoji-picker"
import { FormDialog, FormField } from "@/components/form-dialog"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

import { addCategoryAction, savePageAction } from "./actions"

type Category = { slug: string; title: string; emoji: string }
/** The last item of the category select: opens the form for a new one. */
const NEW_CATEGORY = "__new"
const NOT_MEMBER = "none"

type Member = { id: string; name: string }

// The page as Markdown, with its few fields. Saving makes it live at once
// and keeps the old text as a revision.
export function Editor({
  page,
  categories: given,
  members,
  memberLocked = false,
}: {
  page: {
    path: string
    category: string
    title: string
    summary: string
    body: string
    revision?: number
    memberId?: string | null
    happenedOn?: string | null
  }
  categories: Category[]
  members: Member[]
  /** The page is bound to someone else and this member may not change it. */
  memberLocked?: boolean
}) {
  const [categories, setCategories] = React.useState(given)
  const [adding, setAdding] = React.useState(false)
  const [category, setCategory] = React.useState(page.category)
  const items = [
    ...categories.map((c) => ({
      value: c.slug,
      label: `${c.emoji} ${c.title}`,
    })),
    { value: NEW_CATEGORY, label: "新增分類" },
  ]
  const [memberId, setMemberId] = React.useState(page.memberId ?? NOT_MEMBER)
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
            memberId:
              category === "people" && memberId !== NOT_MEMBER
                ? memberId
                : null,
            happenedOn:
              category === "events"
                ? String(form.get("happenedOn") ?? "") || null
                : null,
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
            onValueChange={(v) =>
              v === NEW_CATEGORY ? setAdding(true) : setCategory(String(v))
            }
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
          <Label htmlFor="path">網址</Label>
          <Input id="path" name="path" defaultValue={page.path} required />
        </div>
      )}
      {category === "people" && (
        <MemberField
          members={members}
          locked={memberLocked}
          value={memberId}
          onChange={setMemberId}
        />
      )}
      {category === "events" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="happenedOn">發生日期</Label>
          <Input
            id="happenedOn"
            name="happenedOn"
            type="date"
            defaultValue={page.happenedOn ?? ""}
          />
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="summary">摘要</Label>
        <Input id="summary" name="summary" defaultValue={page.summary} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="body">內容</Label>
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
      <NewCategory
        open={adding}
        onOpenChange={setAdding}
        onAdded={(added) => {
          setCategories((list) => [...list, added])
          setCategory(added.slug)
        }}
      />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "存檔中…" : "存檔"}
        </Button>
      </div>
    </form>
  )
}

// Which member a person page is about; someone outside the lab has none.
function MemberField({
  members,
  value,
  locked,
  onChange,
}: {
  members: Member[]
  value: string
  locked: boolean
  onChange: (id: string) => void
}) {
  const options = [
    { value: NOT_MEMBER, label: "不是實驗室成員" },
    ...members.map((m) => ({ value: m.id, label: m.name })),
  ]
  return (
    <div className="flex flex-col gap-2">
      <Label>成員</Label>
      <Select
        value={value}
        onValueChange={(v) => onChange(String(v))}
        items={options}
        disabled={locked}
      >
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

// A category for a page that fits none of the others: its name, the folder
// its pages go under, and one emoji. It is added at the end of the list.
function NewCategory({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded: (category: Category) => void
}) {
  const [emoji, setEmoji] = React.useState("📁")
  const [picking, setPicking] = React.useState(false)
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="新增分類"
      submitLabel="新增"
      onSubmit={async (data) => {
        const result = await addCategoryAction({
          title: String(data.get("title") ?? ""),
          slug: String(data.get("slug") ?? ""),
          emoji,
        })
        if (result.error !== undefined) {
          toast.error(result.error)
          throw new Error(result.error)
        }
        onAdded(result.category)
      }}
    >
      <FormField label="名稱" required>
        <Input name="title" maxLength={20} placeholder="讀書會" />
      </FormField>
      <div className="flex flex-col gap-2">
        <Label>圖示</Label>
        <Popover open={picking} onOpenChange={setPicking}>
          <PopoverTrigger
            render={
              <Button
                variant="outline"
                aria-label={`圖示 ${emoji}`}
                className="w-fit"
              >
                {emoji}
              </Button>
            }
          />
          <PopoverContent align="start" className="w-88">
            <EmojiPicker
              className="h-96"
              onPick={(picked) => {
                setEmoji(picked)
                setPicking(false)
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
      <FormField label="網址" required>
        <Input
          name="slug"
          maxLength={30}
          pattern="[a-z][a-z0-9]*(-[a-z0-9]+)*"
          placeholder="reading"
        />
      </FormField>
    </FormDialog>
  )
}
