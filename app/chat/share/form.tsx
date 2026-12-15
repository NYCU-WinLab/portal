"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { FieldList, FieldRow } from "@/components/field-list"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { sendMessage } from "@/lib/chat/send"
import { report } from "@/lib/report"

type Option = { value: string; label: string }

export function ShareForm({
  body,
  channels,
}: {
  body: string
  channels: Option[]
}) {
  const router = useRouter()
  const [to, setTo] = React.useState<string | null>(channels[0]?.value ?? null)
  const [text, setText] = React.useState(body)
  const [busy, setBusy] = React.useState(false)
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        if (!to || !text.trim()) return
        setBusy(true)
        report(
          sendMessage({
            channel_id: to,
            body: text,
            client_ref: crypto.randomUUID(),
          }),
          "已傳送"
        )
          .then(() => router.push(`/chat/${to}`))
          .catch(() => setBusy(false))
      }}
    >
      <FieldList>
        <FieldRow label="傳到">
          <Select value={to} items={channels} onValueChange={setTo}>
            <SelectTrigger className="md:w-64" aria-label="傳到">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {channels.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>
        <FieldRow label="內容">
          <Textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label="內容"
            rows={4}
          />
        </FieldRow>
      </FieldList>
      <Button
        type="submit"
        className="self-start"
        disabled={busy || !to || !text.trim()}
      >
        傳送
      </Button>
    </form>
  )
}
