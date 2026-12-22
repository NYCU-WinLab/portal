import { HashIcon, LockIcon, MegaphoneIcon, UserIcon } from "lucide-react"

import { ChannelItem } from "@/components/channel-list"
import { NameLine } from "@/components/name-line"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import type { listChannels } from "@/lib/actions/chat"
import { avatarSrc } from "@/lib/avatar-src"
import { SELF_NOTE } from "@/lib/chat/shown-name"

/** A channel as list_channels gives it. */
export type ListedChannel = Awaited<
  ReturnType<(typeof listChannels)["run"]>
>["channels"][number]

/** The numbers of all rows add up to the header's (get_unread): a channel
 * set to no notifications counts in neither. An announcement not opened yet
 * keeps the name bold after its message was scrolled past. */
export const unreadOf = (c: ListedChannel) =>
  (c.notify === "none" ? 0 : c.unread) || c.announcements > 0

/** One channel or direct message in a list of them. */
export function ChannelRow({
  channel: c,
  ...item
}: { channel: ListedChannel } & Pick<
  React.ComponentProps<typeof ChannelItem>,
  "current" | "end" | "time" | "detail" | "onNavigate" | "prefetch" | "alert"
>) {
  const icon = c.winlab ? (
    <MegaphoneIcon />
  ) : c.kind === "private" ? (
    <LockIcon />
  ) : c.kind === "public" ? (
    <HashIcon />
  ) : c.peer ? (
    <Avatar aria-hidden className="-my-1">
      {c.peer.avatar && (
        <AvatarImage
          src={avatarSrc(c.peer.id, c.peer.avatar, c.peer.kind)!}
          alt=""
        />
      )}
      <AvatarFallback>{Array.from(c.name.trim())[0] ?? "?"}</AvatarFallback>
    </Avatar>
  ) : (
    <UserIcon />
  )
  return (
    <ChannelItem
      href={`/chat/${c.id}`}
      // Among people, a channel's mark stands in the middle of their pictures.
      icon={
        item.time !== undefined && c.kind !== "dm" ? (
          <span className="flex size-10 shrink-0 items-center justify-center">
            {icon}
          </span>
        ) : (
          icon
        )
      }
      label={
        c.peer ? (
          <NameLine
            name={c.peer.display_name}
            original={c.peer.nickname && c.peer.name}
            owner={c.peer.owner}
            note={c.peer.self ? SELF_NOTE : null}
          />
        ) : (
          c.name
        )
      }
      unread={unreadOf(c)}
      alert={c.kind === "dm" || c.mentions + c.announcements > 0}
      {...item}
    />
  )
}
