"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { report } from "@/lib/report"

import { dm, join, newChannel } from "./actions"

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim()

/** Agent handles typed as "@kilo, @bot". */
export const handles = (raw: string) =>
  raw
    .split(/[\s,，、]+/)
    .map((h) => h.trim())
    .filter(Boolean)
    .map((h) => (h.startsWith("@") ? h : `@${h}`))

export function NewDm({ members }: { members: Member[] }) {
  const router = useRouter()
  const [who, setWho] = React.useState<string | null>(null)

  async function submit(data: FormData) {
    const agent = text(data, "agent")
    const target = agent ? handles(agent)[0] : who
    if (!target) throw new Error("請選對象")
    const pending = dm(target)
    await report(pending, "已開啟")
    const { result } = await pending
    setWho(null)
    if (result) router.push(`/chat/${result.channel_id}`)
  }

  return (
    <FormDialog
      trigger={<Button>傳私訊</Button>}
      title="傳私訊"
      submitLabel="開啟"
      onSubmit={submit}
    >
      <FormField label="成員">
        <MemberCombobox
          className="w-full"
          members={members}
          value={who}
          onValueChange={setWho}
        />
      </FormField>
      <FormField label="或 agent 的 handle">
        <Input name="agent" placeholder="@kilo" autoComplete="off" />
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
      members: [...chosen, ...handles(text(data, "agents"))],
    })
    await report(pending, "已開頻道")
    const { result } = await pending
    setChosen([])
    if (result) router.push(`/chat/${result.id}`)
  }

  return (
    <FormDialog
      trigger={<Button variant="outline">開頻道</Button>}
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
        <Label htmlFor="chat-public">公開（所有成員都能讀、加入）</Label>
        <Switch id="chat-public" checked={open} onCheckedChange={setOpen} />
      </div>
      <FormField label="成員">
        <MemberCombobox
          multiple
          className="w-full"
          members={members}
          value={chosen}
          onValueChange={setChosen}
        />
      </FormField>
      <FormField label="Agent">
        <Input name="agents" placeholder="@kilo" autoComplete="off" />
      </FormField>
    </FormDialog>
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
