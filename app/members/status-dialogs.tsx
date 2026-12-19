"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import type { OffboardingCandidate } from "@/lib/actions/member-lifecycle"
import type { LabStatus } from "@/lib/keycloak"
import {
  MEMBER_STATUS_LABELS,
  OFFBOARDING_KIND_META,
} from "@/lib/member-lifecycle"

import {
  batchUpdateMemberStatusAction,
  inspectMemberOffboardingAction,
  updateMemberStatusAction,
} from "./actions"

export type EditableMember = {
  id: string
  name: string
  username: string
  status: LabStatus
  cohort: number | null
  title: string | null
  user_id: string | null
}

const KEEP_COHORT = "__keep__"
const CLEAR_COHORT = "__clear__"

function cohortOptions(cohorts: number[], currentCohort: number | null) {
  const list = [
    {
      value: KEEP_COHORT,
      label: currentCohort ? `維持 ${currentCohort} 級` : "維持不指定",
    },
    ...cohorts.map((y) => ({ value: String(y), label: `${y} 級` })),
  ]
  if (currentCohort !== null) {
    list.push({ value: CLEAR_COHORT, label: "移除學年度群組" })
  }
  return list
}

export function EditStatusDialog({
  member,
  cohorts,
  assignableStatuses,
  canAddPresenter,
  open,
  onOpenChange,
}: {
  member: EditableMember | null
  cohorts: number[]
  assignableStatuses: readonly LabStatus[]
  canAddPresenter: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  if (!member) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <EditStatusDialogBody
          key={member.id}
          member={member}
          cohorts={cohorts}
          assignableStatuses={assignableStatuses}
          canAddPresenter={canAddPresenter}
          onClose={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  )
}

function EditStatusDialogBody({
  member,
  cohorts,
  assignableStatuses,
  canAddPresenter,
  onClose,
}: {
  member: EditableMember
  cohorts: number[]
  assignableStatuses: readonly LabStatus[]
  canAddPresenter: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const [status, setStatus] = React.useState<LabStatus>(member.status)
  const [cohortValue, setCohortValue] = React.useState<string>(KEEP_COHORT)
  const [note, setNote] = React.useState("")
  const [createOffboarding, setCreateOffboarding] = React.useState(true)
  const [addToPresenters, setAddToPresenters] = React.useState(false)
  const [inspecting, setInspecting] = React.useState(false)
  const [inspectError, setInspectError] = React.useState<string | null>(null)
  const [candidates, setCandidates] = React.useState<OffboardingCandidate[]>([])
  const [selectedKeys, setSelectedKeys] = React.useState<Set<string>>(new Set())
  const [pending, setPending] = React.useState(false)

  React.useEffect(() => {
    if (status !== "alumni" || !createOffboarding) return
    let cancelled = false
    void Promise.resolve().then(async () => {
      if (cancelled) return
      setInspecting(true)
      setInspectError(null)
      const res = await inspectMemberOffboardingAction(member.id)
      if (cancelled) return
      setInspecting(false)
      if (!res.ok) {
        setInspectError(res.error)
        return
      }
      setCandidates(res.data.items)
      setSelectedKeys(
        new Set(
          res.data.items
            .filter((i) => i.canExecute && i.defaultChecked)
            .map((i) => `${i.kind}:${i.targetKey}`)
        )
      )
    })
    return () => {
      cancelled = true
    }
  }, [member.id, status, createOffboarding])

  const statusItems = assignableStatuses.map((s) => ({
    value: s,
    label: MEMBER_STATUS_LABELS[s],
  }))
  const cohortItems = cohortOptions(cohorts, member.cohort)
  const latestCohort = cohorts[0]

  const toggleItem = (key: string, checked: boolean) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setPending(true)
    const cohort =
      cohortValue === KEEP_COHORT
        ? undefined
        : cohortValue === CLEAR_COHORT
          ? null
          : Number(cohortValue)
    const executeItems =
      status === "alumni" && createOffboarding
        ? candidates
            .filter(
              (c) =>
                c.canExecute && selectedKeys.has(`${c.kind}:${c.targetKey}`)
            )
            .map((c) => ({ kind: c.kind, targetKey: c.targetKey }))
        : undefined

    const res = await updateMemberStatusAction({
      keycloakId: member.id,
      status,
      cohort,
      note: note.trim() || undefined,
      createOffboarding,
      addToPresenters,
      executeItems,
    })
    setPending(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const { executed, pendingCount, offboardingId } = res.data
    const failedExec = executed.filter((x) => x.status === "failed")
    if (failedExec.length > 0) {
      toast.warning(
        `已更新 ${member.name} 的狀態，但有 ${failedExec.length} 項離校項目未完成，請到離校進度查看`
      )
    } else if (offboardingId && pendingCount > 0) {
      toast.success(
        `已將 ${member.name} 設為已畢業，尚有 ${pendingCount} 項待處理項目`
      )
    } else {
      toast.success(`已更新 ${member.name} 的成員狀態`)
    }
    onClose()
    router.refresh()
  }

  const showPresenterOption =
    canAddPresenter &&
    member.user_id !== null &&
    member.status === "undergrad" &&
    (status === "master" || status === "doctoral")

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>變更成員狀態：{member.name}</DialogTitle>
        <DialogDescription>
          目前：{MEMBER_STATUS_LABELS[member.status]}
          {member.cohort ? ` ${member.cohort} 級` : ""}（{member.username}）
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {member.status !== "alumni" &&
            assignableStatuses.includes("alumni") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStatus("alumni")
                  setCohortValue(KEEP_COHORT)
                }}
              >
                標記為已畢業
              </Button>
            )}
          {member.status !== "doctoral" &&
            assignableStatuses.includes("doctoral") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStatus("doctoral")
                  if (latestCohort) setCohortValue(String(latestCohort))
                }}
              >
                升級博士
              </Button>
            )}
          {member.status === "undergrad" &&
            assignableStatuses.includes("master") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStatus("master")
                  if (latestCohort) setCohortValue(String(latestCohort))
                }}
              >
                升上碩士
              </Button>
            )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label>目標身分</Label>
            <Select
              value={status}
              onValueChange={(v) => setStatus(v as LabStatus)}
              items={statusItems}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>學年度群組</Label>
            <Select
              value={cohortValue}
              onValueChange={(v) => setCohortValue(String(v))}
              items={cohortItems}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {cohortItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="status-note">備註（選填）</Label>
          <Input
            id="status-note"
            value={note}
            maxLength={200}
            placeholder="例如：114 學年度畢業、直升博班"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {showPresenterOption && (
          <label className="flex items-center justify-between gap-4 border-t border-border pt-3">
            <span>同時加入會議報告順序</span>
            <Switch
              checked={addToPresenters}
              onCheckedChange={setAddToPresenters}
            />
          </label>
        )}

        {status === "alumni" && (
          <div className="flex flex-col gap-3 border-t border-border pt-3">
            <label className="flex items-center justify-between gap-4">
              <span className="font-medium">
                建立離校檢核清單（並自動盤點關聯項目）
              </span>
              <Switch
                checked={createOffboarding}
                onCheckedChange={setCreateOffboarding}
              />
            </label>

            {createOffboarding && (
              <div className="flex flex-col gap-2">
                {inspecting ? (
                  <p className="text-muted-foreground">
                    正在盤點群組信、門禁卡、報告名單與管理職…
                  </p>
                ) : inspectError ? (
                  <p className="text-destructive">{inspectError}</p>
                ) : candidates.length === 0 ? (
                  <p className="text-muted-foreground">
                    沒有偵測到額外待處理的跨系統項目。
                  </p>
                ) : (
                  <>
                    <p className="text-muted-foreground">
                      可勾選要立即執行的項目；未勾選或需其他管理員處理的項目會保留在{" "}
                      <Link
                        href="/members/offboarding"
                        className="underline underline-offset-4"
                      >
                        離校進度
                      </Link>
                      。
                    </p>
                    <ul className="flex flex-col gap-1.5">
                      {candidates.map((item) => {
                        const key = `${item.kind}:${item.targetKey}`
                        const meta = OFFBOARDING_KIND_META[item.kind]
                        return (
                          <li
                            key={key}
                            className="flex items-center justify-between gap-2 border-b border-border py-2"
                          >
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <div className="flex items-center gap-1.5">
                                <Badge variant="outline">{meta.label}</Badge>
                                <span className="truncate">{item.label}</span>
                              </div>
                              {item.blockedReason && (
                                <span className="text-muted-foreground">
                                  {item.blockedReason}
                                </span>
                              )}
                            </div>
                            {item.canExecute && (
                              <Switch
                                checked={selectedKeys.has(key)}
                                onCheckedChange={(checked) =>
                                  toggleItem(key, checked)
                                }
                              />
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "儲存中…" : "確認變更"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

export function BatchStatusDialog({
  members,
  cohorts,
  assignableStatuses,
  defaultStatus,
  open,
  onOpenChange,
  onCompleted,
}: {
  members: EditableMember[]
  cohorts: number[]
  assignableStatuses: readonly LabStatus[]
  defaultStatus: LabStatus
  open: boolean
  onOpenChange: (open: boolean) => void
  onCompleted: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <BatchStatusDialogBody
          key={defaultStatus}
          members={members}
          cohorts={cohorts}
          assignableStatuses={assignableStatuses}
          defaultStatus={defaultStatus}
          onClose={() => onOpenChange(false)}
          onCompleted={onCompleted}
        />
      )}
    </Dialog>
  )
}

function BatchStatusDialogBody({
  members,
  cohorts,
  assignableStatuses,
  defaultStatus,
  onClose,
  onCompleted,
}: {
  members: EditableMember[]
  cohorts: number[]
  assignableStatuses: readonly LabStatus[]
  defaultStatus: LabStatus
  onClose: () => void
  onCompleted: () => void
}) {
  const router = useRouter()
  const [status, setStatus] = React.useState<LabStatus>(defaultStatus)
  const [cohortValue, setCohortValue] = React.useState<string>(KEEP_COHORT)
  const [note, setNote] = React.useState("")
  const [createOffboarding, setCreateOffboarding] = React.useState(true)
  const [pending, setPending] = React.useState(false)

  const statusItems = assignableStatuses.map((s) => ({
    value: s,
    label: MEMBER_STATUS_LABELS[s],
  }))
  const cohortItems = [
    { value: KEEP_COHORT, label: "維持各自原學年度" },
    ...cohorts.map((y) => ({ value: String(y), label: `統一改為 ${y} 級` })),
  ]

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setPending(true)
    const cohort = cohortValue === KEEP_COHORT ? undefined : Number(cohortValue)
    const res = await batchUpdateMemberStatusAction({
      keycloakIds: members.map((m) => m.id),
      status,
      cohort,
      note: note.trim() || undefined,
      createOffboarding,
    })
    setPending(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const { succeeded, failed } = res.data
    if (failed > 0) {
      toast.warning(`批次完成：成功 ${succeeded} 位、失敗 ${failed} 位`)
    } else if (status === "alumni" && createOffboarding) {
      toast.success(`已將 ${succeeded} 位成員設為已畢業並建立離校清單`)
    } else {
      toast.success(`已更新 ${succeeded} 位成員的狀態`)
    }
    onClose()
    onCompleted()
    router.refresh()
  }

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>批次變更成員狀態（{members.length} 位）</DialogTitle>
        <DialogDescription>
          {members.map((m) => m.name).join("、")}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label>目標身分</Label>
          <Select
            value={status}
            onValueChange={(v) => setStatus(v as LabStatus)}
            items={statusItems}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {statusItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label>學年度群組</Label>
          <Select
            value={cohortValue}
            onValueChange={(v) => setCohortValue(String(v))}
            items={cohortItems}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {cohortItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="batch-note">備註（選填）</Label>
          <Input
            id="batch-note"
            value={note}
            maxLength={200}
            placeholder="例如：114 學年度畢業"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {status === "alumni" && (
          <label className="flex items-center justify-between gap-4 border-t border-border pt-3">
            <span>為每位畢業生建立離校檢核清單</span>
            <Switch
              checked={createOffboarding}
              onCheckedChange={setCreateOffboarding}
            />
          </label>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={pending || members.length === 0}>
            {pending ? "執行中…" : `套用到 ${members.length} 位`}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
