import * as React from "react"

import { cn } from "@/lib/utils"

type NameLineProps = {
  /** The name shown: a nickname where one is set, else the name itself. */
  name: string
  /** The name behind a nickname. */
  original?: string | null
  /** An agent's owner. It never gives way to a long name or nickname: it is
   * how a reader tells an agent from a person. */
  owner?: string | null
  /** Anything else worth a glance: an email, a handle, a role. */
  note?: string | null
  className?: string
}

// A name, then its note, muted, such as an agent and its owner. The note is a field
// of its own, never part of the name. The name takes the weight of the text
// around it.
function NameLine({ name, original, owner, note, className }: NameLineProps) {
  const more = [original, note].filter(Boolean).join("，")
  return (
    <span
      data-slot="name-line"
      className={cn("flex max-w-full min-w-0 items-center gap-2", className)}
    >
      <span className="shrink-4 truncate">{name}</span>
      {more && (
        // A note gives way before the name. The name behind a nickname
        // shrinks a quarter as fast as the nickname, so a long nickname
        // cannot hide who it is. (A percentage cap would cut it even with
        // room to spare: the line is only as wide as its text.)
        <span
          className={cn(
            "truncate font-normal text-muted-foreground",
            original ? "shrink" : "shrink-999"
          )}
        >
          {more}
        </span>
      )}
      {owner && (
        <span className="shrink-0 font-normal text-muted-foreground">
          {owner} 的 agent
        </span>
      )}
    </span>
  )
}

export { NameLine, type NameLineProps }
