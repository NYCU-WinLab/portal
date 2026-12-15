"use client"

import * as React from "react"

import { MemberList } from "@/components/member-list"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { avatarSrc } from "@/lib/avatar-src"

import { stamp } from "./text"

type Reader = {
  id: string
  name: string
  /** The name behind a nickname. */
  original?: string | null
  avatar: string | null
}

/** More rows than this get a filter. */
const FILTER_FROM = 20

// Who has read an announcement and who has not, in the side panel: the ones
// still to read first. The page passes new lists as people read.
export function Readers({
  unread,
  read,
}: {
  unread: Reader[]
  read: (Reader & { read_at: string })[]
}) {
  return (
    <Tabs defaultValue="unread" className="min-h-0 flex-1 gap-2">
      <TabsList className="w-full shrink-0">
        <TabsTrigger value="unread">未讀 {unread.length}</TabsTrigger>
        <TabsTrigger value="read">已讀 {read.length}</TabsTrigger>
      </TabsList>
      <TabsContent value="unread" className="flex min-h-0 flex-1 flex-col">
        <Rows people={unread} empty="大家都讀了" />
      </TabsContent>
      <TabsContent value="read" className="flex min-h-0 flex-1 flex-col">
        <Rows people={read} empty="還沒有人讀" />
      </TabsContent>
    </Tabs>
  )
}

function Rows({
  people,
  empty,
}: {
  people: (Reader & { read_at?: string })[]
  empty: string
}) {
  const [query, setQuery] = React.useState("")
  const long = people.length > FILTER_FROM
  const wanted = long ? query.trim().toLowerCase() : ""
  const shown = people.filter((p) =>
    `${p.name} ${p.original ?? ""}`.toLowerCase().includes(wanted)
  )
  return (
    <>
      {long && (
        <Input
          type="search"
          aria-label="找人"
          placeholder="找人"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mb-2 shrink-0"
        />
      )}
      {shown.length ? (
        <MemberList
          className="min-h-0 flex-1"
          groups={[
            {
              people: shown.map((p) => ({
                id: p.id,
                name: p.name,
                original: p.original,
                image: avatarSrc(p.id, p.avatar),
                action: p.read_at && (
                  <time
                    dateTime={p.read_at}
                    className="shrink-0 text-muted-foreground tabular-nums"
                  >
                    {stamp(p.read_at)}
                  </time>
                ),
              })),
            },
          ]}
        />
      ) : (
        <p className="py-8 text-center text-muted-foreground">
          {people.length ? "找不到這個人" : empty}
        </p>
      )}
    </>
  )
}
