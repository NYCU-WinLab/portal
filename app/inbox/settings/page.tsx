import { AddressTabs } from "@/components/address-tabs"
import { pickTab } from "@/lib/pick-tab"
import { PortalShell } from "@/components/portal-shell"
import { SettingsGroup } from "@/components/settings-list"
import { listMembers } from "@/lib/actions/admins"
import { runAction } from "@/lib/actions/define"
import { getInboxWebhook } from "@/lib/actions/inbox-events"
import { getInboxSettings } from "@/lib/actions/inbox-safety"
import { listPushDevices } from "@/lib/actions/push"
import { requireActor } from "@/lib/auth/session"

import { AgentTab } from "../../agents/agent-tab"
import { chatNav, chatPage } from "../../chat/nav"
import { BlockedGroup } from "./blocked-group"
import { NotifyTab } from "./notify-tab"
import { WebhookRow } from "./webhook-row"

// The page's tabs; ?tab= opens one (/agents opens agent).
const tabs = [{ value: "notify" }, { value: "agent" }, { value: "more" }]

export const dynamic = "force-dynamic"

export default async function InboxSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const { tab } = await searchParams
  const initial = pickTab(tabs, tab)
  const actor = await requireActor(
    tab ? `/inbox/settings?tab=${initial}` : "/inbox/settings"
  )
  const [{ webhook }, settings, members, push] = await Promise.all([
    runAction(getInboxWebhook, actor, {}),
    runAction(getInboxSettings, actor, {}),
    runAction(listMembers, actor, {}),
    runAction(listPushDevices, actor, {}),
  ])
  return (
    <PortalShell
      page={chatPage}
      trail={[
        {
          label: "設定",
          href: "/inbox/settings",
          tip: "通知、agent、Webhook 與封鎖",
        },
      ]}
      nav={chatNav}
    >
      <AddressTabs
        initial={initial}
        tabs={[
          {
            value: "notify",
            label: "通知",
            content: (
              <NotifyTab
                push={
                  push.public_key
                    ? {
                        publicKey: push.public_key,
                        devices: push.devices,
                        preview: settings.push_preview,
                      }
                    : null
                }
                mail={{
                  messages: settings.mail_messages,
                  tasks: settings.mail_tasks,
                }}
              />
            ),
          },
          {
            value: "agent",
            label: "Agent",
            content: <AgentTab actor={actor} />,
          },
          {
            value: "more",
            label: "進階",
            content: (
              <div className="flex flex-col gap-4">
                <SettingsGroup>
                  <WebhookRow webhook={webhook} />
                </SettingsGroup>
                <BlockedGroup
                  blocked={settings.blocked}
                  members={members.filter((m) => m.id !== actor.userId)}
                />
              </div>
            ),
          },
        ]}
      />
    </PortalShell>
  )
}
