import * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { NameLine } from "@/components/name-line"
import { cn } from "@/lib/utils"

type Person = {
  id: string
  name: string
  image?: string | null
  /** The name behind a nickname: shown muted after it. */
  original?: string | null
  /** An agent shows whose it is. */
  agent?: { owner: string }
  /** After the name, muted: a role such as owner. */
  role?: string
  /** At the end of the row: one icon button, such as rename, or a muted
   * time. */
  action?: React.ReactNode
}

// Who is in a conversation, as Discord's member pane: people first, then
// agents in a group of their own, each group titled with its count.
function MemberList({
  groups,
  className,
}: {
  /** Without a title a group has no head row: one list whose count is
   * already shown above it, such as on a tab. */
  groups: { title?: string; people: Person[] }[]
  className?: string
}) {
  return (
    <div
      data-slot="member-list"
      className={cn(
        "flex scroll-pb-edge flex-col gap-4 overflow-y-auto pb-edge",
        className
      )}
    >
      {groups
        .filter((group) => group.people.length > 0)
        .map((group) => (
          <section key={group.title ?? ""} className="flex flex-col">
            {group.title && (
              <h3 className="flex h-10 items-center font-medium text-muted-foreground">
                {group.title} {group.people.length}
              </h3>
            )}
            <ul className="flex flex-col">
              {group.people.map((person) => (
                <li key={person.id} className="flex h-12 items-center gap-3">
                  <Avatar>
                    {person.image && <AvatarImage src={person.image} alt="" />}
                    <AvatarFallback>{person.name.slice(0, 1)}</AvatarFallback>
                  </Avatar>
                  <NameLine
                    name={person.name}
                    original={person.original}
                    owner={person.agent?.owner}
                    note={person.role}
                    className="flex-1"
                  />
                  {person.action}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  )
}

export { MemberList, type Person }
