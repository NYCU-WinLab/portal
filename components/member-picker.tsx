"use client"

import * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { NameLine } from "@/components/name-line"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

type PickerMember = {
  id: string
  name: string
  /** A picture; without one the avatar shows the first letter. */
  image?: string | null
  /** Searchable and shown muted after the name. */
  email?: string
  /** The name behind a nickname: searchable and shown muted after it. */
  original?: string | null
  /** An agent: listed after the people, with whose it is. */
  agent?: { owner: string }
  /** A group of people, such as a project: listed after the people. */
  group?: boolean
}

type MemberPickerProps = {
  /** The dialog's title. */
  title: string
  members: PickerMember[]
  /** Ids listed first, in this order: recent conversations. */
  recent?: string[]
  trigger: React.ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
} & (
  | {
      multiple?: false
      /** One tap picks and closes the dialog. */
      onPick: (id: string) => void
    }
  | {
      multiple: true
      /** The confirm button's label; the count follows it. */
      confirmLabel: string
      onConfirm: (ids: string[]) => void | Promise<void>
    }
)

// The dialog is the list: a search box on top, then the people (recent
// first) and the agents, each with its avatar. One choice finishes on tap,
// with no confirm button; choosing several shows checks and one confirm.
// A sheet from the bottom on a phone, centered elsewhere.
function MemberPicker({
  title,
  members,
  recent = [],
  trigger,
  open: given,
  onOpenChange,
  ...choice
}: MemberPickerProps) {
  const [own, setOwn] = React.useState(false)
  const open = given ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
    if (!next) setChosen([])
  }
  const [chosen, setChosen] = React.useState<string[]>([])
  const [pending, setPending] = React.useState(false)

  const byId = new Map(members.map((m) => [m.id, m]))
  const first = recent.flatMap((id) => byId.get(id) ?? [])
  const rest = members.filter((m) => !recent.includes(m.id))
  const groups = [
    { heading: "最近", list: first },
    { heading: "成員", list: rest.filter((m) => !m.agent && !m.group) },
    { heading: "群組", list: rest.filter((m) => m.group) },
    { heading: "Agent", list: rest.filter((m) => m.agent) },
  ].filter((group) => group.list.length > 0)

  function pick(id: string) {
    if (!choice.multiple) {
      choice.onPick(id)
      setOpen(false)
      return
    }
    setChosen((now) =>
      now.includes(id) ? now.filter((c) => c !== id) : [...now, id]
    )
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent sheet className="gap-4 md:h-144" data-slot="member-picker">
        <DialogTitle>{title}</DialogTitle>
        <Command className="min-h-0 flex-1">
          <CommandInput placeholder="搜尋名字" />
          <CommandList className="max-h-none min-h-0 flex-1">
            <CommandEmpty>找不到</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.heading} heading={group.heading}>
                {group.list.map((m) => (
                  <CommandItem
                    key={m.id}
                    value={`${group.heading}:${m.id}`}
                    keywords={[
                      m.name,
                      m.email ?? "",
                      m.agent?.owner ?? "",
                      m.original ?? "",
                    ]}
                    data-checked={choice.multiple && chosen.includes(m.id)}
                    onSelect={() => pick(m.id)}
                    className="h-14 gap-3"
                  >
                    <Avatar aria-hidden>
                      {m.image && <AvatarImage src={m.image} alt="" />}
                      <AvatarFallback>
                        {Array.from(m.name.trim())[0] ?? "?"}
                      </AvatarFallback>
                    </Avatar>
                    <NameLine
                      name={m.name}
                      original={m.original}
                      owner={m.agent?.owner}
                      note={m.agent ? undefined : m.email}
                      className="font-medium"
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
        {choice.multiple && (
          <Button
            disabled={chosen.length === 0 || pending}
            onClick={async () => {
              setPending(true)
              try {
                await choice.onConfirm(chosen)
                setOpen(false)
              } finally {
                setPending(false)
              }
            }}
          >
            {choice.confirmLabel}
            {chosen.length > 0 && ` ${chosen.length} 位`}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}

export { MemberPicker, type PickerMember }
