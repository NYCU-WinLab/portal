import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listMembers } from "@/lib/actions/admins"
import { getInboxWebhook } from "@/lib/actions/inbox-events"
import { getInboxSettings } from "@/lib/actions/inbox-safety"
import { listPushDevices } from "@/lib/actions/push"
import { requireActor } from "@/lib/auth/session"

import { AgentsSection } from "../../agents/section"
import { chatNav, chatPage } from "../../chat/nav"
import { when } from "../when"
import { PushForm } from "./push-form"
import { SafetyForm } from "./safety-form"
import { WebhookForm } from "./webhook-form"

export const dynamic = "force-dynamic"

export default async function InboxSettingsPage() {
  const actor = await requireActor("/inbox/settings")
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
          tip: "通知、寄信、封鎖、Webhook 與 agent",
        },
      ]}
      nav={chatNav}
    >
      <div className="flex flex-col gap-8">
        {push.public_key && (
          <PushForm
            publicKey={push.public_key}
            devices={push.devices}
            preview={settings.push_preview}
          />
        )}
        <SafetyForm
          mail={{
            messages: settings.mail_messages,
            tasks: settings.mail_tasks,
          }}
          blocked={settings.blocked}
          members={members.filter((m) => m.id !== actor.userId)}
        />
        <WebhookForm
          url={webhook?.url ?? ""}
          saved={!!webhook}
          status={
            !webhook
              ? null
              : webhook.disabled_at
                ? `已停用：連續失敗 ${webhook.failures} 次，最後是「${webhook.last_error}」`
                : webhook.last_error
                  ? `重試中：${webhook.last_error}`
                  : webhook.last_success_at
                    ? `正常，上次送達 ${when(new Date(webhook.last_success_at))}`
                    : "正常"
          }
          disabled={!!webhook?.disabled_at}
        />
        <AgentsSection actor={actor} />
      </div>
    </PortalShell>
  )
}
