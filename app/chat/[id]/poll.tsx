"use client"

import * as React from "react"

import { DatePicker, toDateString } from "@/components/date-picker"
import { FormDialog, FormField } from "@/components/form-dialog"
import { PollCard } from "@/components/poll-card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import type { ShownPoll } from "@/lib/actions/message-polls"
import { avatarSrc } from "@/lib/avatar-src"
import { MAX_OPTION, MAX_OPTIONS, MAX_QUESTION } from "@/lib/chat/poll"
import { report } from "@/lib/report"

import { newPoll } from "../actions"
import { day, stamp } from "./text"

export type Me = {
  id: string
  username: string | null
  name: string
  avatar: string | null
}

/** When it closes: the time today, with the date on another day. */
const closing = (at: string) =>
  `${day(at) === day(new Date().toISOString()) ? "今天 " : ""}${stamp(at)} 截止`

/** The options the reader has chosen once one is turned on or off. */
export const choice = (poll: ShownPoll, id: string, on: boolean) => {
  const mine = poll.options.filter((o) => o.mine).map((o) => o.id)
  if (!on) return mine.filter((o) => o !== id)
  return poll.multiple ? [...mine, id] : [id]
}

/** The poll once the reader's choice is these options. */
export function voted(poll: ShownPoll, chosen: string[], me: Me): ShownPoll {
  const had = poll.options.some((o) => o.mine)
  return {
    ...poll,
    voters: poll.voters + (chosen.length ? 1 : 0) - (had ? 1 : 0),
    options: poll.options.map((o) => {
      const mine = chosen.includes(o.id)
      if (mine === o.mine) return o
      const others = o.people.filter((p) => p.id !== me.id)
      const self = {
        id: me.id,
        name: me.name,
        display_name: me.name,
        label: me.name,
        note: null,
        owner: null,
        nickname: null,
        avatar: me.avatar,
      }
      return {
        ...o,
        mine,
        count: o.count + (mine ? 1 : -1),
        people: mine ? [...others, self] : others,
      }
    }),
  }
}

/** A poll in its message. */
export function MessagePoll({
  question,
  poll,
  onVote,
  onVoters,
}: {
  question: React.ReactNode
  poll: ShownPoll
  /** The reader's whole choice. Absent where they may not write. */
  onVote?: (chosen: string[]) => void
  onVoters: () => void
}) {
  return (
    <PollCard
      question={question}
      multiple={poll.multiple}
      closed={poll.closed}
      closes={poll.closes_at ? closing(poll.closes_at) : undefined}
      voters={poll.voters}
      options={poll.options.map((o) => ({
        id: o.id,
        label: o.text,
        count: o.count,
        mine: o.mine,
        people: o.people.map((p) => ({
          name: p.display_name,
          image: avatarSrc(p.id, p.avatar),
        })),
      }))}
      onVote={onVote && ((id, on) => onVote(choice(poll, id, on)))}
      onVoters={onVoters}
    />
  )
}

/** The longest a browser timer runs; a poll further off waits for a later
 * visit. */
const MAX_TIMER = 2 ** 31 - 1

/** Reads the page again when the next of these polls closes. Nothing is sent
 * at that moment: a poll is closed because its time has passed. */
export function usePollClosing(polls: ShownPoll[], refresh: () => void) {
  const next = polls
    .flatMap((p) => (p.closes_at && !p.closed ? [Date.parse(p.closes_at)] : []))
    .sort((a, b) => a - b)[0]
  React.useEffect(() => {
    if (next === undefined) return
    let timer: ReturnType<typeof setTimeout>
    const wait = () => {
      const left = next - Date.now()
      if (left > MAX_TIMER) return
      // A clock ahead of the server's asks too soon, so it asks again until
      // the page comes back with the poll closed.
      timer = setTimeout(
        () => {
          refresh()
          wait()
        },
        left > 0 ? left + 300 : 5000
      )
    }
    wait()
    return () => clearTimeout(timer)
  }, [next, refresh])
}

/** Empty rows a new poll starts with; filling the last one adds another. */
const ROWS = ["", ""]

function OptionInputs({
  id,
  values,
  onChange,
}: {
  id: string
  values: string[]
  onChange: (values: string[]) => void
}) {
  return values.map((value, i) => (
    <Input
      key={i}
      id={i === 0 ? id : undefined}
      aria-label={`選項 ${i + 1}`}
      value={value}
      required={i < ROWS.length}
      maxLength={MAX_OPTION}
      autoComplete="off"
      onChange={(event) => {
        const next = values.with(i, event.target.value)
        if (next.at(-1) && next.length < MAX_OPTIONS) next.push("")
        onChange(next)
      }}
    />
  ))
}

export function NewPoll({
  open,
  onOpenChange,
  channelId,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  channelId: string
  onDone: () => void
}) {
  const id = React.useId()
  const [options, setOptions] = React.useState(ROWS)
  const [multiple, setMultiple] = React.useState(false)
  const [date, setDate] = React.useState<Date | null>(null)
  const reset = () => {
    setOptions(ROWS)
    setMultiple(false)
    setDate(null)
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) reset()
      }}
      title="發起投票"
      submitLabel="送出"
      onSubmit={async (data) => {
        const time = String(data.get("time") ?? "")
        // A time alone is today's; a day alone lasts until it ends.
        const closes =
          date || time
            ? new Date(
                `${toDateString(date ?? new Date())}T${time || "23:59"}:00`
              ).toISOString()
            : undefined
        await report(
          newPoll({
            channel_id: channelId,
            question: String(data.get("question") ?? ""),
            options: options.map((o) => o.trim()).filter(Boolean),
            multiple,
            ...(closes && { closes_at: closes }),
          }),
          "已送出"
        )
        onDone()
      }}
    >
      <FormField label="問題" required>
        <Input name="question" maxLength={MAX_QUESTION} autoComplete="off" />
      </FormField>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-option`} className="gap-1">
          選項
          <span aria-hidden className="text-destructive">
            *
          </span>
        </Label>
        <OptionInputs
          id={`${id}-option`}
          values={options}
          onChange={setOptions}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <Label htmlFor={`${id}-multiple`}>可複選</Label>
        <Switch
          id={`${id}-multiple`}
          checked={multiple}
          onCheckedChange={setMultiple}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="截止日期">
          <DatePicker
            value={date}
            onValueChange={setDate}
            disabledDays={{ before: new Date() }}
          />
        </FormField>
        <FormField label="截止時間">
          <Input name="time" type="time" />
        </FormField>
      </div>
    </FormDialog>
  )
}
