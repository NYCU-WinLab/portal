import {
  ChartPieIcon,
  CloudIcon,
  FolderIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react"

import {
  ChannelItem,
  ChannelList,
  ChannelSection,
} from "@/components/channel-list"
import { ChatLayout, type ChatView } from "@/components/chat-layout"
import { PortalShell } from "@/components/portal-shell"
import { isAdmin } from "@/lib/actions/authz"
import { type Actor } from "@/lib/actions/define"
import { bytes } from "@/lib/bytes"
import { nextcloudConfigured } from "@/lib/nextcloud"

import type { Row } from "./files"
import { cloudPage, nextcloudPage } from "./nav"

const places = {
  mine: {
    label: "我的檔案",
    href: "/cloud/mine",
    tip: "你放的檔案",
    icon: <FolderIcon />,
  },
  shared: {
    label: "共用",
    href: "/cloud/shared",
    tip: "別人的檔案",
    icon: <UsersIcon />,
  },
  trash: {
    label: "垃圾桶",
    href: "/cloud/trash",
    tip: "已刪除的檔案",
    icon: <Trash2Icon />,
  },
  usage: {
    label: "用量",
    href: "/cloud/usage",
    tip: "全實驗室用了多少空間",
    icon: <ChartPieIcon />,
  },
}
export type Place = keyof typeof places

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})
const taipei = (date: Date) =>
  Object.fromEntries(parts.formatToParts(date).map((p) => [p.type, p.value]))

/** Today and yesterday by name, then 12/10 15:30, then 2025/12/10. */
export function when(date: Date) {
  const now = new Date()
  const at = taipei(date)
  const isDay = (day: Date) => {
    const d = taipei(day)
    return d.year === at.year && d.month === at.month && d.day === at.day
  }
  const time = `${at.hour}:${at.minute}`
  if (isDay(now)) return `今天 ${time}`
  if (isDay(new Date(now.getTime() - 24 * 3600_000))) return `昨天 ${time}`
  const day = `${at.month}/${at.day}`
  return at.year === taipei(now).year ? `${day} ${time}` : `${at.year}/${day}`
}

/** Whole days until then, at least 1. */
export const daysUntil = (date: Date) =>
  Math.max(1, Math.ceil((date.getTime() - Date.now()) / 86_400_000))

/** An entry as its row shows it, written out here so the server and the
 * browser never disagree about what day it is. */
export const row = (entry: {
  id: string
  name: string
  kind: string
  size: number
  modified: Date
}): Row => ({
  id: entry.id,
  name: entry.name,
  kind: entry.kind === "folder" ? "folder" : "file",
  size: entry.kind === "file" ? bytes(entry.size) : undefined,
  time: when(entry.modified),
})

// Every cloud page, laid out as chat is: the places on the left (the whole
// screen on a phone at /cloud), the folder beside them, one thing's sharing
// at the right.
export async function CloudScreen({
  actor,
  place,
  view = "conversation",
  aside,
  children,
}: {
  actor: Actor
  place: Place
  view?: ChatView
  aside?: React.ReactNode
  children: React.ReactNode
}) {
  const admin = await isAdmin(actor, "portal")
  const { label, href, tip } = places[place]
  const item = (key: Place) => (
    <ChannelItem
      href={places[key].href}
      icon={places[key].icon}
      label={places[key].label}
      current={key === place}
    />
  )
  return (
    <PortalShell
      page={cloudPage}
      trail={view === "channels" ? [] : [{ label, href, tip }]}
      layout="fill"
    >
      <ChatLayout
        view={aside ? "aside" : view}
        labels={{ channels: "位置", conversation: "檔案" }}
        aside={aside}
        channels={
          <ChannelList>
            <ChannelSection title="檔案">
              {item("mine")}
              {item("shared")}
              {item("trash")}
            </ChannelSection>
            {(admin || nextcloudConfigured()) && (
              <ChannelSection title="其他">
                {admin && item("usage")}
                {nextcloudConfigured() && (
                  <ChannelItem
                    href={nextcloudPage.href}
                    icon={<CloudIcon />}
                    label={nextcloudPage.label}
                  />
                )}
              </ChannelSection>
            )}
          </ChannelList>
        }
      >
        {children}
      </ChatLayout>
    </PortalShell>
  )
}
