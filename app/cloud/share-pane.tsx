"use client"

import * as React from "react"
import { usePathname, useRouter } from "next/navigation"
import { UserPlusIcon, UsersIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { ChatPane } from "@/components/chat-layout"
import { MemberPicker, type PickerMember } from "@/components/member-picker"
import {
  SettingsGroup,
  SettingsRow,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings-list"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { report } from "@/lib/report"

import { closeLink, openLink, share, unshare } from "./actions"

const roles = [
  { value: "viewer", label: "可檢視" },
  { value: "editor", label: "可編輯" },
  { value: "none", label: "移除" },
]
const LENGTHS = [1, 7, 30, 90, 365]

type Share = {
  id: string
  /** What share() takes to change the role. */
  who: string
  group: boolean
  name: string
  image?: string | null
  role: "viewer" | "editor"
}

/** Who may use one file or folder. Every change saves itself. */
export function SharePane({
  id,
  name,
  people,
  shares,
  link,
}: {
  id: string
  name: string
  /** Members and project groups it is not shared with yet. */
  people: PickerMember[]
  shares: Share[]
  link: { url: string; days: number } | null
}) {
  const router = useRouter()
  const path = usePathname()
  const [pending, start] = React.useTransition()
  const save = (work: Promise<{ error?: string }>, done: string) =>
    start(() => report(work, done).catch(() => {}))

  return (
    <ChatPane
      title={name}
      actions={
        <>
          <MemberPicker
            title={`分享「${name}」`}
            members={people}
            trigger={
              <Button
                variant="ghost"
                size="icon"
                aria-label="加成員或專案群組"
                disabled={pending}
              >
                <UserPlusIcon />
              </Button>
            }
            onPick={(who) => save(share(id, who, "viewer"), "已分享")}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label="關閉"
            onClick={() => router.push(path, { scroll: false })}
          >
            <XIcon />
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pb-edge">
        {shares.length > 0 && (
          <SettingsGroup>
            {shares.map((s) => (
              <SettingsRow
                key={s.id}
                label={s.name}
                icon={
                  s.group ? (
                    <UsersIcon />
                  ) : (
                    <Avatar aria-hidden>
                      {s.image && <AvatarImage src={s.image} alt="" />}
                      <AvatarFallback>
                        {Array.from(s.name.trim())[0] ?? "?"}
                      </AvatarFallback>
                    </Avatar>
                  )
                }
              >
                <span className="w-28">
                  <Select
                    value={s.role}
                    items={roles}
                    disabled={pending}
                    onValueChange={(role: string | null) =>
                      role === "none"
                        ? save(unshare(id, s.id), "已停止分享")
                        : role &&
                          save(
                            share(id, s.who, role as Share["role"]),
                            "已儲存"
                          )
                    }
                  >
                    <SelectTrigger aria-label={`${s.name}的權限`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {roles.map((r) => (
                        <SelectItem key={r.value} value={r.value}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </span>
              </SettingsRow>
            ))}
          </SettingsGroup>
        )}
        <div className="flex flex-col gap-4">
          <SettingsGroup>
            <SettingsSwitch
              label="公開連結"
              checked={!!link}
              disabled={pending}
              onCheckedChange={(on) =>
                on
                  ? save(openLink(id), "有連結的人都能看，30 天後失效")
                  : save(closeLink(id), "連結已關閉")
              }
            />
            {link && (
              <SettingsSelect
                label="到期"
                value={String(link.days)}
                items={[...new Set([...LENGTHS, link.days])]
                  .sort((a, b) => a - b)
                  .map((d) => ({ value: String(d), label: `${d} 天後` }))}
                disabled={pending}
                onValueChange={(days) =>
                  save(openLink(id, Number(days)), "已儲存")
                }
              />
            )}
          </SettingsGroup>
          {link && (
            <Button
              variant="outline"
              onClick={() =>
                void navigator.clipboard.writeText(link.url).then(
                  () => toast.success("已複製連結"),
                  () => toast.error("複製失敗")
                )
              }
            >
              複製連結
            </Button>
          )}
        </div>
      </div>
    </ChatPane>
  )
}
