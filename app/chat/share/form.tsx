"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import { FieldList, FieldRow } from "@/components/field-list"
import { ObjectCard } from "@/components/object-card"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import type { Ref, ShownCard } from "@/lib/chat/refs"
import { sendMessage } from "@/lib/chat/send"
import { report } from "@/lib/report"

type Option = { value: string; label: string }

export function ShareForm({
  body,
  card,
  channels,
}: {
  body: string
  /** The portal object to send, as the sender sees it. */
  card?: { ref: Ref; shown: ShownCard }
  channels: Option[]
}) {
  const router = useRouter()
  const [to, setTo] = React.useState<string | null>(channels[0]?.value ?? null)
  const [text, setText] = React.useState(body)
  const [busy, setBusy] = React.useState(false)
  const ready = to && (text.trim() || card?.shown.state === "shown")
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready) return
        setBusy(true)
        report(
          sendMessage({
            channel_id: to,
            body: text,
            ...(card && { refs: [card.ref] }),
            client_ref: crypto.randomUUID(),
          }),
          "已傳送"
        )
          .then(() => router.push(`/chat/${to}`))
          .catch(() => setBusy(false))
      }}
    >
      {card && <ObjectCard kind={card.ref.kind} card={card.shown} />}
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
            className="sm:w-96"
          />
        </FieldRow>
      </FieldList>
      <Button type="submit" className="self-start" disabled={busy || !ready}>
        傳送
      </Button>
    </form>
  )
}
