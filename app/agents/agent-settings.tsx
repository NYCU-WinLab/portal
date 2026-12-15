"use client"

import {
  SettingsGroup,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings-list"
import { report } from "@/lib/report"

import { setAgentNotice, setPrimary } from "../chat/actions"

const NONE = "none"

/** The primary agent sits in the member's direct messages; one at most. */
export function AgentInMessages({
  agents,
  primary,
}: {
  agents: { id: string; name: string }[]
  primary: string | null
}) {
  return (
    <SettingsGroup>
      <SettingsSelect
        label="放進私訊的 agent"
        value={primary ?? NONE}
        items={[
          ...agents.map((a) => ({ value: a.id, label: a.name })),
          { value: NONE, label: "不放" },
        ]}
        onValueChange={(id) =>
          report(
            setPrimary(id === NONE ? null : id),
            id === NONE ? "已移出私訊" : "已放進私訊"
          ).catch(() => {})
        }
      />
    </SettingsGroup>
  )
}

const kinds = [
  { kind: "tasks", label: "指派給我的任務" },
  { kind: "mentions", label: "有人 @我" },
  { kind: "direct_messages", label: "私訊我" },
] as const

/** What the member's agents hear of: each on unless turned off. */
export function AgentNotices({
  settings,
}: {
  settings: Record<(typeof kinds)[number]["kind"], boolean>
}) {
  return (
    <SettingsGroup title="Agent 會收到">
      {kinds.map(({ kind, label }) => (
        <SettingsSwitch
          key={kind}
          label={label}
          checked={settings[kind]}
          onCheckedChange={(on) =>
            report(setAgentNotice(kind, on), on ? "已開啟" : "已關閉").catch(
              () => {}
            )
          }
        />
      ))}
    </SettingsGroup>
  )
}
