import { ChatPane } from "@/components/chat-layout"
import { SettingsGroup, SettingsRow } from "@/components/settings-list"
import { Progress } from "@/components/ui/progress"
import { requireAdminPage } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import { getCloudUsage } from "@/lib/actions/files-space"
import { requireActor } from "@/lib/auth/session"
import { bytes } from "@/lib/bytes"

import { Path } from "../path"
import { CloudScreen } from "../screen"

export const dynamic = "force-dynamic"

export default async function UsagePage() {
  const actor = await requireActor("/cloud/usage")
  await requireAdminPage(actor, "portal")
  const usage = await runAction(getCloudUsage, actor, {})
  const percent = Math.round((usage.stored / usage.total) * 100)
  return (
    <CloudScreen actor={actor} place="usage">
      <ChatPane
        title={<Path trail={[{ name: "用量", href: "/cloud/usage" }]} />}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto pt-2 pb-edge">
          <div className="flex flex-col gap-2">
            <p className="tabular-nums">
              {bytes(usage.stored, 1000)}，上限 {bytes(usage.total, 1000)}，用了{" "}
              {percent}%
            </p>
            <Progress value={percent} aria-label="雲端用量" />
          </div>
          <SettingsGroup>
            {usage.members.map((m) => (
              <SettingsRow
                key={m.user_id}
                label={m.name}
                value={bytes(m.bytes, 1000)}
              />
            ))}
          </SettingsGroup>
        </div>
      </ChatPane>
    </CloudScreen>
  )
}
