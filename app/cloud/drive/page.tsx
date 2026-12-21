import Link from "next/link"

import { ChatPane } from "@/components/chat-layout"
import { SettingsGroup, SettingsRow } from "@/components/settings-list"
import { runAction } from "@/lib/actions/define"
import { listDrivePasswords } from "@/lib/actions/files-drive"
import { requireActor } from "@/lib/auth/session"
import { filesConfigured } from "@/lib/files"

import { Path } from "../path"
import { CloudScreen } from "../screen"

import { CreateDrivePassword, RevokeDrivePassword } from "./forms"

export const dynamic = "force-dynamic"

const day = (date: Date) =>
  date.toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  })

// The cloud as a network drive (issue 720): one password per device, for
// Finder, Windows Explorer and other WebDAV clients.
export default async function DrivePage() {
  const actor = await requireActor("/cloud/drive")
  if (!filesConfigured()) return null
  const drive = await runAction(listDrivePasswords, actor, {})
  return (
    <CloudScreen actor={actor} place="drive">
      <ChatPane
        title={<Path trail={[{ name: "網路磁碟", href: "/cloud/drive" }]} />}
        actions={
          <CreateDrivePassword address={drive.address} user={drive.user} />
        }
      >
        <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto pt-2 pb-edge">
          <p>
            把雲端接成電腦上的磁碟。每台裝置建一個密碼，步驟見{" "}
            <Link className="underline" href="/wiki/life/cloud-drive">
              網路磁碟
            </Link>
            。
          </p>
          <SettingsGroup>
            <SettingsRow label="位址" value={drive.address} />
            <SettingsRow label="使用者名稱" value={drive.user} />
          </SettingsGroup>
          <SettingsGroup title="裝置">
            {drive.passwords.map((p) => (
              <SettingsRow
                key={p.id}
                label={p.name}
                note={[
                  `建立 ${day(p.createdAt)}`,
                  p.lastUsedAt ? `上次 ${day(p.lastUsedAt)}` : "還沒用過",
                ].join("，")}
              >
                <RevokeDrivePassword id={p.id} name={p.name} />
              </SettingsRow>
            ))}
          </SettingsGroup>
        </div>
      </ChatPane>
    </CloudScreen>
  )
}
