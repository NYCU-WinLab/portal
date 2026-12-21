import {
  ActivityIcon,
  ArchiveIcon,
  ChartPieIcon,
  CloudIcon,
  FolderIcon,
  FolderKanbanIcon,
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
import { runAction } from "@/lib/actions/define"
import { listProjects } from "@/lib/actions/files-projects"
import { requireActor } from "@/lib/auth/session"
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
/** A fixed place, a project's folder by its id, or the archived ones. */
export type Place = keyof typeof places | `project:${string}` | "archived"

/** The member's open projects, and whether any of theirs is archived. */
async function projects() {
  if (!filesConfigured()) return { open: [], archived: false }
  const actor = await requireActor("/cloud")
  const [open, archived] = await Promise.all([
    runAction(listProjects, actor, {}),
    runAction(listProjects, actor, { archived: true }),
  ])
  return { open: open.projects, archived: archived.projects.length > 0 }
}

// Every cloud page, laid out as chat is: the places on the left (the whole
// screen on a phone at /cloud), the folder beside them, one thing's sharing
// at the right.
export async function CloudScreen({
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
  const mine = await projects()
  const item = (key: keyof typeof places) => (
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
            </ChannelSection>
            {(mine.open.length > 0 || mine.archived) && (
              <ChannelSection title="專案">
                {mine.open.map((p) => (
                  <ChannelItem
                    key={p.folder_id}
                    href={`/cloud/${p.folder_id}`}
                    icon={<FolderKanbanIcon />}
                    label={p.name}
                    current={place === `project:${p.folder_id}`}
                  />
                ))}
                {mine.archived && (
                  <ChannelItem
                    href="/cloud/archived"
                    icon={<ArchiveIcon />}
                    label="已封存"
                    current={place === "archived"}
                  />
                )}
              </ChannelSection>
            )}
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
