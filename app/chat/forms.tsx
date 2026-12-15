"use client"

import { useRouter } from "next/navigation"
import { PlusIcon } from "lucide-react"
import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { report } from "@/lib/report"

import { dm, join, newChannel } from "./actions"

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim()

const plus = (label: string) => (
  <Button variant="ghost" size="icon" aria-label={label} className="size-10">
    <PlusIcon />
  </Button>
)

/** One searchable list of members and agents (agents as "@handle"). */
export function NewDm({ members }: { members: Member[] }) {
  const router = useRouter()
  const [who, setWho] = React.useState<string | null>(null)

  async function submit() {
    if (!who) throw new Error("請選對象")
    const pending = dm(who)
    await report(pending, "已開啟")
    const { result } = await pending
    setWho(null)
    if (result) router.push(`/chat/${result.channel_id}`)
  }

  return (
    <FormDialog
      trigger={plus("傳私訊")}
      title="傳私訊"
      submitLabel="開啟"
      onSubmit={submit}
    >
      <FormField label="對象">
        <MemberCombobox
          members={members}
          value={who}
          onValueChange={setWho}
          placeholder="選擇對象"
        />
      </FormField>
    </FormDialog>
  )
}

export function NewChannel({ members }: { members: Member[] }) {
  const router = useRouter()
  const [chosen, setChosen] = React.useState<string[]>([])
  const [open, setOpen] = React.useState(false)

  async function submit(data: FormData) {
    const pending = newChannel({
      kind: open ? "public" : "private",
      name: text(data, "name"),
      topic: text(data, "topic") || undefined,
      members: chosen,
    })
    await report(pending, "已開頻道")
    const { result } = await pending
    setChosen([])
    if (result) router.push(`/chat/${result.id}`)
  }

  return (
    <FormDialog
      trigger={plus("開頻道")}
      size="wide"
      title="開頻道"
      submitLabel="開"
      onSubmit={submit}
    >
      <FormField label="名稱" required>
        <Input name="name" required maxLength={80} autoComplete="off" />
      </FormField>
      <FormField label="說明">
        <Input name="topic" maxLength={250} autoComplete="off" />
      </FormField>
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor="chat-public">公開</Label>
        <Switch id="chat-public" checked={open} onCheckedChange={setOpen} />
      </div>
      <FormField label="成員">
        <MemberCombobox
          multiple
          members={members}
          value={chosen}
          onValueChange={setChosen}
        />
      </FormField>
    </FormDialog>
  )
}

/** All or My tasks: tasks are threads with a status, a filter of the
 * same list. */
export function ChannelFilter({ show }: { show: "all" | "tasks" }) {
  const router = useRouter()
  return (
    <Tabs
      value={show}
      onValueChange={(value) =>
        router.push(value === "tasks" ? "/chat?show=tasks" : "/chat")
      }
    >
      <TabsList className="w-full">
        <TabsTrigger value="all">全部</TabsTrigger>
        <TabsTrigger value="tasks">我的工作</TabsTrigger>
      </TabsList>
    </Tabs>
  )
}

export function JoinButton({ channelId }: { channelId: string }) {
  const [pending, start] = React.useTransition()
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(() => report(join(channelId), "已加入").catch(() => {}))
      }
    >
      {pending ? "加入中…" : "加入"}
    </Button>
  )
}
