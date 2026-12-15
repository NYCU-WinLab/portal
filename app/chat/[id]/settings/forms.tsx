"use client"

import { XIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { type Member, MemberCombobox } from "@/components/member-combobox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { report } from "@/lib/report"

import {
  addMembers,
  changeChannel,
  leave,
  removeMember,
  setNotify,
} from "../../actions"

export function ChannelDetails({
  channelId,
  name,
  topic,
}: {
  channelId: string
  name: string
  topic: string
}) {
  const [pending, start] = React.useTransition()
  return (
    <form
      className="flex flex-col gap-6"
      action={(data) =>
        start(() =>
          report(
            changeChannel({
              channel_id: channelId,
              name: String(data.get("name") ?? ""),
              topic: String(data.get("topic") ?? ""),
            }),
            "已儲存"
          ).catch(() => {})
        )
      }
    >
      <FormField label="名稱" required>
        <Input name="name" defaultValue={name} required maxLength={80} />
      </FormField>
      <FormField label="說明">
        <Input name="topic" defaultValue={topic} maxLength={250} />
      </FormField>
      <Button type="submit" className="self-start" disabled={pending}>
        {pending ? "儲存中…" : "儲存"}
      </Button>
    </form>
  )
}

const notifyModes = [
  { value: "all", label: "所有訊息" },
  { value: "mentions", label: "只有 @我" },
  { value: "none", label: "不通知" },
]

export function NotifySelect({
  channelId,
  value,
}: {
  channelId: string
  value: string
}) {
  return (
    <Select
      value={value}
      items={notifyModes}
      onValueChange={(next) =>
        next &&
        report(setNotify(channelId, String(next)), "已儲存").catch(() => {})
      }
    >
      <SelectTrigger aria-label="通知" className="md:w-48">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {notifyModes.map((m) => (
          <SelectItem key={m.value} value={m.value}>
            {m.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function AddMembers({
  channelId,
  members,
}: {
  channelId: string
  members: Member[]
}) {
  const [chosen, setChosen] = React.useState<string[]>([])
  return (
    <FormDialog
      trigger={<Button variant="outline">加人</Button>}
      size="wide"
      title="加人"
      submitLabel="加入"
      onSubmit={async () => {
        if (!chosen.length) throw new Error("請選要加的人")
        await report(addMembers(channelId, chosen), "已加入")
        setChosen([])
      }}
    >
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

export function RemoveMember({
  channelId,
  member,
  label,
}: {
  channelId: string
  member: string
  label: string
}) {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="移出"
              onClick={() => setOpen(true)}
            />
          }
        >
          <XIcon />
        </TooltipTrigger>
        <TooltipContent>移出</TooltipContent>
      </Tooltip>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`把 ${label} 移出頻道？`}
        confirmLabel="移出"
        variant="destructive"
        onConfirm={() => report(removeMember(channelId, member), "已移出")}
      />
    </>
  )
}

export function ArchiveChannel({
  channelId,
  archived,
}: {
  channelId: string
  archived: boolean
}) {
  return archived ? (
    <Button
      variant="outline"
      className="self-start"
      onClick={() =>
        report(
          changeChannel({ channel_id: channelId, archived: false }),
          "已恢復"
        ).catch(() => {})
      }
    >
      恢復
    </Button>
  ) : (
    <ConfirmDialog
      trigger={
        <Button variant="outline" className="self-start">
          封存
        </Button>
      }
      title="封存這個頻道？"
      confirmLabel="封存"
      onConfirm={() =>
        report(
          changeChannel({ channel_id: channelId, archived: true }),
          "已封存"
        )
      }
    />
  )
}

export function LeaveChannel({ channelId }: { channelId: string }) {
  const router = useRouter()
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">離開</Button>}
      title="離開這個頻道？"
      confirmLabel="離開"
      onConfirm={async () => {
        await report(leave(channelId), "已離開")
        router.push("/chat")
      }}
    />
  )
}

/** In a dm: the member takes their own agent out of this conversation. */
export function RemoveMyAgent({
  channelId,
  handle,
  label,
}: {
  channelId: string
  handle: string
  label: string
}) {
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">移出 {label}</Button>}
      title={`把 ${label} 移出這個私訊？`}
      confirmLabel="移出"
      variant="destructive"
      onConfirm={() => report(removeMember(channelId, `@${handle}`), "已移出")}
    />
  )
}
