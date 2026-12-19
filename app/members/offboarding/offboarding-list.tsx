"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { EmptyState } from "@/components/empty-state"
import { SectionHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { taipeiTime } from "@/lib/applications/review-display"
import {
  OFFBOARDING_KIND_META,
  type OffboardingItemKind,
  type OffboardingItemStatus,
  OFFBOARDING_STATUS_LABELS,
} from "@/lib/member-lifecycle"

import {
  executeOffboardingItemAction,
  resolveOffboardingItemAction,
  setOffboardingMailRuleAction,
} from "../actions"

export type OffboardingItemView = {
  id: string
  kind: OffboardingItemKind
  targetKey: string
  label: string
  status: OffboardingItemStatus
  handledAt: Date | string | null
  handlerName: string | null
  error: string | null
  canExecute: boolean
  canResolve: boolean
}

export type OffboardingCaseView = {
  id: string
  targetKeycloakId: string
  targetName: string
  targetUsername: string
  targetEmail: string | null
  starterName: string | null
  startedAt: Date | string
  completedAt: Date | string | null
  note: string | null
  items: OffboardingItemView[]
}

export type ManageableMailGroup = {
  id: string
  email: string
  name: string
  rule: "remove" | "add" | null
}

const RULE_NONE = "__none__"
const ruleOptions = [
  { value: RULE_NONE, label: "不自動帶入" },
  { value: "remove", label: "畢業時預設移出" },
  { value: "add", label: "畢業時預設加入（校友群）" },
]

export function OffboardingList({
  offboardings,
  canEditMailRules,
  googleGroupsConfigured,
  manageableMailGroups,
}: {
  offboardings: OffboardingCaseView[]
  canEditMailRules: boolean
  googleGroupsConfigured: boolean
  manageableMailGroups: ManageableMailGroup[]
}) {
  const router = useRouter()
  const [busyId, setBusyId] = React.useState<string | null>(null)

  const openCases = offboardings.filter((c) => !c.completedAt)
  const completedCases = offboardings.filter((c) => Boolean(c.completedAt))

  const handleExecute = async (itemId: string) => {
    setBusyId(itemId)
    const res = await executeOffboardingItemAction(itemId)
    setBusyId(null)
    if (!res.ok) {
      toast.error(res.error)
      router.refresh()
      return
    }
    toast.success("已執行離校項目")
    router.refresh()
  }

  const handleResolve = async (
    itemId: string,
    status: "kept" | "done" | "pending"
  ) => {
    setBusyId(itemId)
    const res = await resolveOffboardingItemAction(itemId, status)
    setBusyId(null)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(
      status === "kept"
        ? "已標記為保留"
        : status === "pending"
          ? "已重新開啟項目"
          : "已標記為完成"
    )
    router.refresh()
  }

  const handleMailRuleChange = async (groupId: string, value: string) => {
    setBusyId(`rule:${groupId}`)
    const action = value === RULE_NONE ? null : (value as "remove" | "add")
    const res = await setOffboardingMailRuleAction(groupId, action)
    setBusyId(null)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("已更新畢業預設群組信規則")
    router.refresh()
  }

  const renderCaseList = (cases: OffboardingCaseView[], emptyLabel: string) => {
    if (cases.length === 0) return <EmptyState noun={emptyLabel} />
    return (
      <div className="flex flex-col gap-6">
        {cases.map((c) => {
          const doneCount = c.items.filter(
            (i) => i.status === "done" || i.status === "kept"
          ).length
          return (
            <section
              key={c.id}
              className="flex flex-col gap-3 border-b border-border pb-6"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{c.targetName}</span>
                  <span className="text-muted-foreground">
                    {c.targetUsername}
                    {c.targetEmail ? `，${c.targetEmail}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <span>
                    {doneCount} / {c.items.length} 項完成
                  </span>
                  <Badge variant="outline">
                    {c.completedAt ? "已結案" : "進行中"}
                  </Badge>
                </div>
              </div>
              <div className="text-muted-foreground">
                發起：{c.starterName ?? "系統"}，{taipeiTime(c.startedAt)}
                {c.note ? `，備註：${c.note}` : ""}
              </div>
              {c.items.length === 0 ? (
                <p className="text-muted-foreground">沒有跨系統待辦項目。</p>
              ) : (
                <ul className="flex flex-col divide-y divide-border">
                  {c.items.map((item) => {
                    const meta = OFFBOARDING_KIND_META[item.kind]
                    const isPending =
                      item.status === "pending" || item.status === "failed"
                    const isBusy = busyId === item.id
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline">{meta.label}</Badge>
                            <Link
                              href={meta.href}
                              prefetch
                              className="truncate hover:underline"
                            >
                              {item.label}
                            </Link>
                            <Badge
                              variant={
                                item.status === "failed"
                                  ? "destructive"
                                  : "outline"
                              }
                            >
                              {OFFBOARDING_STATUS_LABELS[item.status]}
                            </Badge>
                          </div>
                          {item.error && (
                            <p className="text-destructive">{item.error}</p>
                          )}
                          {item.handledAt && !isPending && (
                            <p className="text-muted-foreground">
                              {item.handlerName ?? "管理員"}，
                              {taipeiTime(item.handledAt)}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {isPending && item.canExecute && (
                            <Button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleExecute(item.id)}
                            >
                              {isBusy
                                ? "執行中…"
                                : item.kind === "project_group"
                                  ? "標記已確認"
                                  : "執行"}
                            </Button>
                          )}
                          {isPending && item.canResolve && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => handleResolve(item.id, "kept")}
                            >
                              保留
                            </Button>
                          )}
                          {!isPending && item.canResolve && (
                            <Button
                              type="button"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => handleResolve(item.id, "pending")}
                            >
                              重開
                            </Button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-10">
      <Tabs defaultValue="open">
        <TabsList>
          <TabsTrigger value="open">進行中 ({openCases.length})</TabsTrigger>
          <TabsTrigger value="completed">
            已結案 ({completedCases.length})
          </TabsTrigger>
        </TabsList>
        <TabsContent value="open" className="mt-6">
          {renderCaseList(openCases, "進行中的離校清單")}
        </TabsContent>
        <TabsContent value="completed" className="mt-6">
          {renderCaseList(completedCases, "已結案的離校清單")}
        </TabsContent>
      </Tabs>

      {canEditMailRules && googleGroupsConfigured && (
        <section className="flex flex-col gap-4">
          <SectionHeader title="畢業預設群組信規則" />
          <p className="text-muted-foreground">
            設為「畢業時預設移出」的群組會在成員畢業盤點時自動預勾移出；「畢業時預設加入」則會建議將校友加入該群組。
          </p>
          {manageableMailGroups.length === 0 ? (
            <EmptyState noun="可管理的群組信" />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {manageableMailGroups.map((group) => (
                <li
                  key={group.id}
                  className="flex flex-wrap items-center justify-between gap-4 py-3"
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{group.name}</span>
                    <span className="truncate text-muted-foreground">
                      {group.email}
                    </span>
                  </div>
                  <Select
                    value={group.rule ?? RULE_NONE}
                    disabled={busyId === `rule:${group.id}`}
                    onValueChange={(v) =>
                      handleMailRuleChange(group.id, String(v))
                    }
                    items={ruleOptions}
                  >
                    <SelectTrigger className="md:w-56">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ruleOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
