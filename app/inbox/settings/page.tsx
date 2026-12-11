import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { getInboxWebhook } from "@/lib/actions/inbox-events"
import { requireActor } from "@/lib/auth/session"

import { inboxPage } from "../nav"
import { when } from "../when"
import { WebhookForm } from "./webhook-form"

export const dynamic = "force-dynamic"

export default async function InboxSettingsPage() {
  const actor = await requireActor("/inbox/settings")
  const { webhook } = await runAction(getInboxWebhook, actor, {})
  return (
    <PortalShell page={inboxPage}>
      <div className="flex flex-col gap-8">
        <PageHeader title="通知" />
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
      </div>
    </PortalShell>
  )
}
