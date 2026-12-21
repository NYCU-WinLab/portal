import {
  ActivityIcon,
  ArchiveIcon,
  FolderKanbanIcon,
  ChartPieIcon,
  CloudIcon,
  FolderIcon,
  HardDriveIcon,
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
import { filesConfigured } from "@/lib/files"
import { nextcloudConfigured } from "@/lib/nextcloud"

import { cloudPage, nextcloudPage } from "./nav"

const places = {
  mine: {
    label: "我的檔案",
    href: "/cloud/mine",
    icon: <FolderIcon />,
  },
  shared: {
    label: "共用",
    href: "/cloud/shared",
    icon: <UsersIcon />,
  },
  trash: {
    label: "垃圾桶",
    href: "/cloud/trash",
    icon: <Trash2Icon />,
  },
  drive: {
    label: "網路磁碟",
    href: "/cloud/drive",
    icon: <HardDriveIcon />,
  },
  activity: {
    label: "動態",
    href: "/cloud/activity",
    icon: <ActivityIcon />,
  },
  usage: {
    label: "用量",
    href: "/cloud/usage",
    icon: <ChartPieIcon />,
  },
}
export type Place = keyof typeof places | `p:${string}` | "archived"

// Prototype for issue 786: made-up projects.
export const protoProjects = [
  { slug: "alpha", name: "Alpha 計畫" },
  { slug: "beta", name: "Beta 量測" },
  { slug: "gamma", name: "Gamma 平台" },
]

// Every cloud page, laid out as chat is: the places on the left (the whole
// screen on a phone at /cloud), the folder beside them, one thing's sharing
// at the right.
export function CloudScreen({
  place,
  view = "conversation",
  aside,
  children,
}: {
  place: Place
  view?: ChatView
  aside?: React.ReactNode
  children: React.ReactNode
}) {
  const item = (key: keyof typeof places) => (
    <ChannelItem
      href={places[key].href}
      icon={places[key].icon}
      label={places[key].label}
      current={key === place}
    />
  )
  const archivedOut = process.env.PROTO786_ARCHIVED === "1"
  return (
    <PortalShell page={cloudPage} layout="fill">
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
              {item("activity")}
            </ChannelSection>
            <ChannelSection title="專案">
              {protoProjects
                .filter((p) => !(archivedOut && p.slug === "beta"))
                .map((p) => (
                  <ChannelItem
                    key={p.slug}
                    href={`/cloud/p786/${p.slug}`}
                    icon={<FolderKanbanIcon />}
                    label={p.name}
                    current={place === `p:${p.slug}`}
                  />
                ))}
              <ChannelItem
                href="/cloud/p786/archived"
                icon={<ArchiveIcon />}
                label="已封存"
                current={place === "archived"}
              />
            </ChannelSection>
            {(filesConfigured() || nextcloudConfigured()) && (
              <ChannelSection title="其他">
                {filesConfigured() && item("drive")}
                {filesConfigured() && item("usage")}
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
