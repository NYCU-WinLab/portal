import {
  ActivityIcon,
  ChartPieIcon,
  CloudIcon,
  DownloadIcon,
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
import { Button } from "@/components/ui/button"
import { PortalShell } from "@/components/portal-shell"
import { isAdmin } from "@/lib/actions/authz"
import { type Actor } from "@/lib/actions/define"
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
export type Place = keyof typeof places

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
  const item = (key: Place) => (
    <ChannelItem
      href={places[key].href}
      icon={places[key].icon}
      label={places[key].label}
      current={key === place}
    />
  )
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
              {item("drive")}
            </ChannelSection>
            {filesConfigured() && (
              <div className="p-2">
                <Button
                  variant="outline"
                  className="w-full"
                  render={<a href="/cloud/export" download />}
                >
                  <DownloadIcon />
                  全部匯出
                </Button>
              </div>
            )}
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
