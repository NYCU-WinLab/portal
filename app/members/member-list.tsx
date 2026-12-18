"use client"

import * as React from "react"
import Link from "next/link"
import { CheckSquareIcon, PencilIcon, SquareIcon } from "lucide-react"

import { EmptyState } from "@/components/empty-state"
import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
} from "@/components/focus"
import { SectionHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { MemberStatus } from "@/lib/actions/members"
import { ACCOUNTS_ADMIN_STATUSES } from "@/lib/member-lifecycle"

import {
  BatchStatusDialog,
  type EditableMember,
  EditStatusDialog,
} from "./status-dialogs"

type Member = {
  id: string
  name: string
  name_en: string
  username: string
  email: string | null
  phone: string | null
  student_id: string | null
  status: MemberStatus
  cohort: number | null
  title: string | null
  user_id: string | null
  aliases: string[]
  wiki: string | null
}

export type MemberManagementConfig = {
  configured: boolean
  cohorts: number[]
  isPortalAdmin: boolean
  isAccountsAdmin: boolean
  assignableStatuses: readonly MemberStatus[]
  selfKeycloakId: string | null
  canAddPresenter: boolean
  openOffboardingIds: string[]
}

const statusLabel: Record<MemberStatus, string> = {
  teacher: "老師",
  assistant: "助理",
  doctoral: "博士",
  master: "碩士",
  undergrad: "大學部",
  alumni: "已畢業",
}
const CURRENT = "current"
const ALL = "all"
const filters = [
  { value: CURRENT, label: "在學與在職" },
  { value: ALL, label: "全部" },
  ...Object.entries(statusLabel).map(([value, label]) => ({ value, label })),
]

// The directory the lab used to keep on www.winlab.tw/directory: search
// across every field, one section per status. Alumni stay out of the
// default view; they are most of the list.
export function MemberList({
  members,
  initialQuery = "",
  management = null,
}: {
  members: Member[]
  initialQuery?: string
  management?: MemberManagementConfig | null
}) {
  const [query, setQuery] = React.useState(initialQuery)
  // A link from a wiki person page names the member: find them even when
  // they have graduated.
  const [filter, setFilter] = React.useState(initialQuery ? ALL : CURRENT)
  const [editing, setEditing] = React.useState<EditableMember | null>(null)
  const [batchMode, setBatchMode] = React.useState(false)
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [batchOpen, setBatchOpen] = React.useState(false)
  const [batchDefaultStatus, setBatchDefaultStatus] =
    React.useState<MemberStatus>("alumni")

  const q = query.trim().toLowerCase()
  const shown = members.filter(
    (m) =>
      (filter === ALL ||
        (filter === CURRENT ? m.status !== "alumni" : m.status === filter)) &&
      [
        m.name,
        m.name_en,
        m.username,
        m.email,
        m.phone,
        m.student_id,
        m.title,
        ...m.aliases,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
  )
  const sections = (Object.keys(statusLabel) as MemberStatus[])
    .map((status) => ({
      status,
      members: shown.filter((m) => m.status === status),
    }))
    .filter((section) => section.members.length > 0)

  const openOffboarding = React.useMemo(
    () => new Set(management?.openOffboardingIds ?? []),
    [management?.openOffboardingIds]
  )

  const canEditMember = (m: Member) => {
    if (!management?.configured) return false
    if (management.selfKeycloakId === m.id) return false
    if (management.isPortalAdmin) return true
    return (
      management.isAccountsAdmin && ACCOUNTS_ADMIN_STATUSES.includes(m.status)
    )
  }

  const editableShown = shown.filter(canEditMember)
  const selectedMembers = members.filter(
    (m) => selected.has(m.id) && canEditMember(m)
  )

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allShownSelected =
    editableShown.length > 0 && editableShown.every((m) => selected.has(m.id))

  const toggleSelectAllShown = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allShownSelected) {
        for (const m of editableShown) next.delete(m.id)
      } else {
        for (const m of editableShown) next.add(m.id)
      }
      return next
    })
  }

  return (
    <div className="flex flex-col gap-8">
      {management && !management.configured && (
        <p className="text-muted-foreground">
          尚未設定 Keycloak 後端管理帳號（KEYCLOAK_ADMIN_CLIENT_ID /
          _SECRET），目前僅供檢視。
        </p>
      )}
      {/* Counts the people listed, so it follows the filter and the search. */}
      <Focus>
        <FocusLabel>
          {filters.find((f) => f.value === filter)?.label}
        </FocusLabel>
        <FocusTitle>
          <FocusHighlight>{shown.length}</FocusHighlight> 位成員
        </FocusTitle>
      </Focus>
      <div className="flex flex-wrap gap-2">
        <Input
          className="min-w-0 flex-1"
          placeholder="搜尋姓名、暱稱、Email、電話或學號"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Select
          value={filter}
          onValueChange={(v) => setFilter(String(v))}
          items={filters}
        >
          <SelectTrigger className="md:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {filters.map((f) => (
              <SelectItem key={f.value} value={f.value}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {management?.configured && (
          <Button
            type="button"
            variant={batchMode ? "default" : "outline"}
            onClick={() => {
              setBatchMode((prev) => !prev)
              setSelected(new Set())
            }}
          >
            {batchMode ? "結束批次" : "批次變更"}
          </Button>
        )}
      </div>

      {batchMode && management?.configured && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 py-3">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={toggleSelectAllShown}
              disabled={editableShown.length === 0}
            >
              {allShownSelected ? "取消全選" : "全選目前結果"}
            </Button>
            <span className="text-muted-foreground">
              已選 {selectedMembers.length} 位
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={selectedMembers.length === 0}
              onClick={() => {
                setBatchDefaultStatus("doctoral")
                setBatchOpen(true)
              }}
            >
              批次變更狀態
            </Button>
            <Button
              type="button"
              disabled={selectedMembers.length === 0}
              onClick={() => {
                setBatchDefaultStatus("alumni")
                setBatchOpen(true)
              }}
            >
              批次設為已畢業
            </Button>
          </div>
        </div>
      )}

      {sections.length === 0 ? (
        <EmptyState
          noun="成員"
          query={query.trim() || undefined}
          onClearQuery={() => setQuery("")}
        />
      ) : (
        sections.map((section) => (
          <section key={section.status} className="flex flex-col gap-2">
            <SectionHeader
              title={`${statusLabel[section.status]} ${section.members.length}`}
            />
            <ul className="flex flex-col">
              {section.members.map((m) => {
                const editable = canEditMember(m)
                const isSelected = selected.has(m.id)
                return (
                  <li
                    key={m.id}
                    className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-2"
                  >
                    {batchMode && management?.configured && (
                      <button
                        type="button"
                        disabled={!editable}
                        aria-label={`選取 ${m.name}`}
                        onClick={() => toggleSelect(m.id)}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-foreground disabled:opacity-30"
                      >
                        {isSelected ? (
                          <CheckSquareIcon className="h-4 w-4 text-foreground" />
                        ) : (
                          <SquareIcon className="h-4 w-4" />
                        )}
                      </button>
                    )}
                    <span className="flex min-w-40 flex-1 flex-col">
                      <span className="flex items-center gap-2 truncate">
                        <span className="truncate">
                          {m.wiki ? (
                            <Link
                              href={`/wiki/${m.wiki}`}
                              prefetch
                              className="-my-2 inline-block py-2 hover:underline"
                            >
                              {m.name}
                            </Link>
                          ) : (
                            m.name
                          )}
                          {m.title && (
                            <span className="ml-2 text-muted-foreground">
                              {m.title}
                            </span>
                          )}
                        </span>
                        {openOffboarding.has(m.id) && (
                          <Link href="/members/offboarding" prefetch>
                            <Badge variant="outline">離校中</Badge>
                          </Link>
                        )}
                      </span>
                      {(m.name_en || m.aliases.length > 0) && (
                        <span className="truncate text-muted-foreground">
                          {[m.name_en, ...m.aliases].filter(Boolean).join("、")}
                        </span>
                      )}
                    </span>
                    {m.email && (
                      <a
                        href={`mailto:${m.email}`}
                        className="-my-2 min-w-0 truncate py-2 text-muted-foreground hover:text-foreground sm:w-64"
                      >
                        {m.email}
                      </a>
                    )}
                    <span className="w-32 shrink-0 text-muted-foreground tabular-nums">
                      {m.phone ? (
                        <a
                          href={`tel:${m.phone}`}
                          className="-my-2 inline-block py-2 hover:text-foreground"
                        >
                          {m.phone}
                        </a>
                      ) : null}
                    </span>
                    <span className="hidden w-28 shrink-0 font-mono text-muted-foreground tabular-nums md:block">
                      {m.student_id}
                    </span>
                    {editable && !batchMode && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`變更 ${m.name} 的狀態`}
                        onClick={() => setEditing(m)}
                      >
                        <PencilIcon />
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}

      {management && (
        <>
          <EditStatusDialog
            member={editing}
            cohorts={management.cohorts}
            assignableStatuses={management.assignableStatuses}
            canAddPresenter={management.canAddPresenter}
            open={editing !== null}
            onOpenChange={(open) => {
              if (!open) setEditing(null)
            }}
          />
          <BatchStatusDialog
            members={selectedMembers}
            cohorts={management.cohorts}
            assignableStatuses={management.assignableStatuses}
            defaultStatus={batchDefaultStatus}
            open={batchOpen}
            onOpenChange={setBatchOpen}
            onCompleted={() => {
              setSelected(new Set())
              setBatchMode(false)
            }}
          />
        </>
      )}
    </div>
  )
}
