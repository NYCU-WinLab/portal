"use client"

import { Button } from "@/components/ui/button"
import { report } from "@/lib/report"

import { release } from "./actions"

export type HeldSend = {
  id: string
  label: string
  summary: string
  client: string | null
}

// What the member's agents sent while held: nothing of it reached anyone.
export function HeldSends({ sends }: { sends: HeldSend[] }) {
  return (
    <ul className="flex flex-col">
      {sends.map((s) => (
        <li
          key={s.id}
          className="flex flex-col gap-2 border-b border-border py-3 sm:flex-row sm:items-center sm:gap-4"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{s.summary}</span>
            <span className="truncate text-muted-foreground">
              {s.label}，{s.client ?? "agent"}
            </span>
          </span>
          <span className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              onClick={() =>
                report(release(s.id, true), "已送出").catch(() => {})
              }
            >
              放行
            </Button>
            <Button
              variant="ghost"
              onClick={() =>
                report(release(s.id, false), "已捨棄").catch(() => {})
              }
            >
              捨棄
            </Button>
          </span>
        </li>
      ))}
    </ul>
  )
}
