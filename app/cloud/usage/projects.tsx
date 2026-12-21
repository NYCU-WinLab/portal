"use client"

import * as React from "react"

import { FormDialog, FormField } from "@/components/form-dialog"
import { RowMenu } from "@/components/row-menu"
import { SettingsGroup, SettingsRow } from "@/components/settings-list"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { bytes } from "@/lib/bytes"
import { report } from "@/lib/report"

import { archive, setProject, unarchive } from "../actions"

export type ProjectUsage = {
  folder_id: string
  name: string
  stored: number
  limit: number
  archived: boolean
  owner_id: string | null
  owner: string | null
  people: { id: string; name: string }[]
}

const GB = 1024 ** 3
const NONE = "none"

// Every project folder, for portal admins: who owns it (who may archive
// it), how much it may hold, and archiving it from here too (issue 786).
export function ProjectsUsage({ projects }: { projects: ProjectUsage[] }) {
  const [owner, setOwner] = React.useState<ProjectUsage | null>(null)
  const [limit, setLimit] = React.useState<ProjectUsage | null>(null)
  if (!projects.length) return null
  const people = owner
    ? [
        { value: NONE, label: "沒有負責人" },
        ...owner.people.map((p) => ({ value: p.id, label: p.name })),
        // An owner who has left the group still shows as who they are.
        ...(owner.owner_id && !owner.people.some((p) => p.id === owner.owner_id)
          ? [{ value: owner.owner_id, label: owner.owner ?? "" }]
          : []),
      ]
    : []
  return (
    <>
      <SettingsGroup title="專案">
        {projects.map((p) => (
          <SettingsRow
            key={p.folder_id}
            label={p.name}
            badge={p.archived && <Badge variant="muted">已封存</Badge>}
            note={p.owner ?? "沒有負責人"}
            value={`${bytes(p.stored)} / ${bytes(p.limit)}`}
          >
            <RowMenu label={p.name}>
              <DropdownMenuItem onClick={() => setOwner(p)}>
                設定負責人
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setLimit(p)}>
                調整上限
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() =>
                  void report(
                    p.archived ? unarchive(p.folder_id) : archive(p.folder_id),
                    p.archived
                      ? `已取消封存「${p.name}」`
                      : `已封存「${p.name}」`
                  ).catch(() => {})
                }
              >
                {p.archived ? "取消封存" : "封存"}
              </DropdownMenuItem>
            </RowMenu>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <FormDialog
        key={`owner-${owner?.folder_id}`}
        open={!!owner}
        onOpenChange={(open) => !open && setOwner(null)}
        title="設定負責人"
        submitLabel="儲存"
        onSubmit={(data) => {
          const value = String(data.get("owner") ?? NONE)
          return report(
            setProject(owner!.folder_id, {
              owner_id: value === NONE ? null : value,
            }),
            "已設定負責人"
          )
        }}
      >
        <FormField label="負責人">
          <Select
            name="owner"
            defaultValue={owner?.owner_id ?? NONE}
            items={people}
          >
            <SelectTrigger aria-label="負責人">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {people.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      </FormDialog>
      <FormDialog
        key={`limit-${limit?.folder_id}`}
        open={!!limit}
        onOpenChange={(open) => !open && setLimit(null)}
        title="調整上限"
        submitLabel="儲存"
        onSubmit={(data) =>
          report(
            setProject(limit!.folder_id, {
              limit_gb: Number(data.get("limit")),
            }),
            "已調整上限"
          )
        }
      >
        <FormField label="上限 (GB)" required>
          <Input
            name="limit"
            type="number"
            min={1}
            max={2000}
            step={1}
            defaultValue={limit ? Math.round(limit.limit / GB) : undefined}
          />
        </FormField>
      </FormDialog>
    </>
  )
}
