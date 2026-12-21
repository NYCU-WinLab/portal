import { DownloadIcon } from "lucide-react"

import { ChatPane } from "@/components/chat-layout"
import { SettingsGroup, SettingsRow } from "@/components/settings-list"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { isAdmin } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import { getMyCloudUsage } from "@/lib/actions/files"
import { getCloudUsage } from "@/lib/actions/files-space"
import { requireActor } from "@/lib/auth/session"
import { bytes } from "@/lib/bytes"

import { Path } from "../path"
import { CloudScreen } from "../screen"

export const dynamic = "force-dynamic"

// The member's own space, the whole lab's for portal admins, and at the
// bottom the way to take every file out.
export default async function UsagePage() {
  const actor = await requireActor("/cloud/usage")
  const [mine, lab] = await Promise.all([
    runAction(getMyCloudUsage, actor, {}),
    isAdmin(actor, "portal").then((admin) =>
      admin ? runAction(getCloudUsage, actor, {}) : null
    ),
  ])
  const share = (used: number, total: number) =>
    Math.min(100, Math.round((used / total) * 100))
  return (
    <CloudScreen place="usage">
      <ChatPane
        title={<Path trail={[{ name: "用量", href: "/cloud/usage" }]} />}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto pt-2 pb-edge">
          <div className="flex flex-col gap-2">
            <p className="tabular-nums">
              你用了 {bytes(mine.stored)}，上限 {bytes(mine.limit)}
            </p>
            <Progress
              value={share(mine.stored, mine.limit)}
              aria-label="我的用量"
            />
          </div>
          {lab && (
            <>
              <div className="flex flex-col gap-2">
                <p className="tabular-nums">
                  全實驗室 {bytes(lab.stored, 1000)}，上限{" "}
                  {bytes(lab.total, 1000)}，用了 {share(lab.stored, lab.total)}%
                </p>
                <Progress
                  value={share(lab.stored, lab.total)}
                  aria-label="雲端用量"
                />
              </div>
              <SettingsGroup title="專案">
                {[
                  ["Alpha 計畫", "12.4 GB / 100 GB"],
                  ["Beta 量測", "38.2 GB / 100 GB"],
                  ["Gamma 平台", "91.0 GB / 150 GB"],
                ].map(([label, value]) => (
                  <SettingsRow key={label} label={label} value={value}>
                    <Button variant="outline">調整上限</Button>
                  </SettingsRow>
                ))}
              </SettingsGroup>
              <SettingsGroup title="成員">
                {lab.members.map((m) => (
                  <SettingsRow
                    key={m.user_id}
                    label={m.name}
                    value={bytes(m.bytes, 1000)}
                  />
                ))}
              </SettingsGroup>
            </>
          )}
          <SettingsGroup>
            <SettingsRow label="全部匯出">
              <Button
                variant="outline"
                render={<a href="/cloud/export" download />}
              >
                <DownloadIcon />
                下載
              </Button>
            </SettingsRow>
          </SettingsGroup>
        </div>
      </ChatPane>
    </CloudScreen>
  )
}
