import * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

type Person = {
  id: string
  name: string
  image?: string | null
  /** An agent shows whose it is and the agent badge. */
  agent?: { owner: string }
  /** After the name, muted: a role such as owner. */
  role?: string
}

// Who is in a conversation, as Discord's member pane: people first, then
// agents in a group of their own, each group titled with its count.
function MemberList({
  groups,
  className,
}: {
  groups: { title: string; people: Person[] }[]
  className?: string
}) {
  return (
    <div
      data-slot="member-list"
      className={cn("flex flex-col gap-4 overflow-y-auto pb-4", className)}
    >
      {groups
        .filter((group) => group.people.length > 0)
        .map((group) => (
          <section key={group.title} className="flex flex-col">
            <h3 className="flex h-10 items-center font-medium text-muted-foreground">
              {group.title} {group.people.length}
            </h3>
            <ul className="flex flex-col">
              {group.people.map((person) => (
                <li key={person.id} className="flex h-12 items-center gap-3">
                  <Avatar>
                    {person.image && <AvatarImage src={person.image} alt="" />}
                    <AvatarFallback>{person.name.slice(0, 1)}</AvatarFallback>
                  </Avatar>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate">{person.name}</span>
                    {(person.agent || person.role) && (
                      <span className="truncate text-muted-foreground">
                        {person.agent
                          ? `${person.agent.owner} 的 agent`
                          : person.role}
                      </span>
                    )}
                    {person.agent && <Badge variant="outline">agent</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  )
}

export { MemberList, type Person }
