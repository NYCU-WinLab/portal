"use client"

import * as React from "react"

import { Badge } from "@/components/ui/badge"
import { ComboboxContent, ComboboxTrigger } from "@/components/ui/combobox"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover } from "@/components/ui/popover"

type Member = {
  id: string
  name: string
  /** Searchable and shown muted after the name. */
  email?: string
  /** An agent: listed after the people, with whose it is and the agent
   * badge. */
  agent?: { owner: string }
}

type MemberComboboxProps = {
  members: Member[]
  placeholder?: string
  disabled?: boolean
  className?: string
  id?: string
} & (
  | {
      multiple?: false
      value: string | null
      onValueChange: (id: string | null) => void
    }
  | {
      multiple: true
      value: string[]
      onValueChange: (ids: string[]) => void
    }
)

// Pick lab members by name or email, and agents by name or owner, in one
// list: people first, then agents under their own heading. One choice
// closes the menu; with multiple, the menu stays open and choices toggle.
function MemberCombobox({
  members,
  placeholder = "選擇成員",
  disabled,
  className,
  id,
  ...choice
}: MemberComboboxProps) {
  const [open, setOpen] = React.useState(false)
  const chosen = choice.multiple
    ? choice.value
    : choice.value
      ? [choice.value]
      : []

  function pick(memberId: string) {
    if (choice.multiple) {
      choice.onValueChange(
        chosen.includes(memberId)
          ? chosen.filter((value) => value !== memberId)
          : [...chosen, memberId]
      )
    } else {
      choice.onValueChange(memberId === choice.value ? null : memberId)
      setOpen(false)
    }
  }

  const people = members.filter((member) => !member.agent)
  const agents = members.filter((member) => member.agent)

  const names = members
    .filter((member) => chosen.includes(member.id))
    .map((member) => member.name)
    .join("、")

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <ComboboxTrigger
        id={id}
        disabled={disabled}
        placeholder={placeholder}
        className={className}
      >
        {names}
      </ComboboxTrigger>
      <ComboboxContent>
        <Command>
          <CommandInput
            placeholder={agents.length ? "搜尋名字" : "搜尋姓名或信箱"}
          />
          <CommandList>
            <CommandEmpty>找不到</CommandEmpty>
            {[
              { heading: agents.length ? "成員" : undefined, list: people },
              { heading: "Agent", list: agents },
            ]
              .filter((group) => group.list.length > 0)
              .map((group) => (
                <CommandGroup
                  key={group.heading ?? "all"}
                  heading={group.heading}
                >
                  {group.list.map((member) => (
                    <CommandItem
                      key={member.id}
                      value={member.id}
                      keywords={[
                        member.name,
                        member.email ?? "",
                        member.agent?.owner ?? "",
                      ]}
                      data-checked={chosen.includes(member.id)}
                      onSelect={() => pick(member.id)}
                    >
                      <span className="shrink-0">{member.name}</span>
                      {member.agent ? (
                        <>
                          <span className="truncate text-muted-foreground">
                            {member.agent.owner} 的 agent
                          </span>
                          <Badge variant="outline">agent</Badge>
                        </>
                      ) : (
                        member.email && (
                          <span className="truncate text-muted-foreground">
                            {member.email}
                          </span>
                        )
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
          </CommandList>
        </Command>
      </ComboboxContent>
    </Popover>
  )
}

export { MemberCombobox, type Member }
