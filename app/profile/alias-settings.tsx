"use client"

import * as React from "react"

import { FieldList, FieldRow } from "@/components/field-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import { addAlias, removeAlias } from "./actions"

// The names other members call this member by. Agents look them up with
// resolve_member, so "send this to 球球" reaches the right person.
export function AliasSettings({ aliases }: { aliases: string[] }) {
  const [text, setText] = React.useState("")

  return (
    <FieldList>
      <FieldRow label="暱稱">
        <div className="flex flex-col gap-2">
          {aliases.length > 0 && (
            <ul className="flex flex-col">
              {aliases.map((alias) => (
                <li key={alias} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{alias}</span>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      report(removeAlias(alias), "已移除").catch(() => {})
                    }
                  >
                    移除
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              const alias = text.trim()
              if (!alias) return
              report(addAlias(alias), "已新增")
                .then(() => setText(""))
                .catch(() => {})
            }}
          >
            <Input
              value={text}
              placeholder="球球、GitHub 帳號、英文名"
              aria-label="新暱稱"
              maxLength={40}
              className="w-56"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                // Enter that picks an IME candidate must not add the alias.
                if (
                  event.key === "Enter" &&
                  (event.nativeEvent.isComposing || event.keyCode === 229)
                )
                  event.preventDefault()
              }}
            />
            <Button type="submit" variant="outline">
              新增
            </Button>
          </form>
        </div>
      </FieldRow>
    </FieldList>
  )
}
