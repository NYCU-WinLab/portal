"use client"

import { PhoneIcon } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { wantCall } from "@/components/call-wanted"
import { AvatarStack } from "@/components/avatar-stack"
import { Button } from "@/components/ui/button"
import type { ShownCall } from "@/lib/actions/call-cards"
import { avatarSrc } from "@/lib/avatar-src"

import { startCallAction } from "../actions"

const openCall = (channelId: string, callId: string) =>
  `/chat/${channelId}?call=${callId}`

/** The phone in a conversation's header: starts a call, or joins the one
 * going on. */
export function CallButton({ channelId }: { channelId: string }) {
  const router = useRouter()
  const [pending, start] = React.useTransition()
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-10"
      aria-label="通話"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const { result, error } = await startCallAction(channelId)
          if (!result) {
            toast.error(error ?? "發起不了通話")
            return
          }
          wantCall(result.call_id)
          router.push(openCall(channelId, result.call_id), { scroll: false })
        })
      }
    >
      <PhoneIcon />
    </Button>
  )
}

/** The one who was called missed it however the ringing stopped. */
const says = (call: ShownCall, mine: boolean) =>
  ({
    ringing: "等待接聽",
    active: "通話中",
    ended: `通話 ${call.minutes} 分鐘`,
    missed: "未接",
    declined: "已拒接",
    cancelled: mine ? "已取消" : "未接",
  })[call.state]

/** A call on the timeline: its state, who is in it now and a way in; its
 * length once it ended. The button sits 4px inside the menu corner. */
export function CallCard({
  call,
  canJoin,
  mine,
}: {
  call: ShownCall
  canJoin: boolean
  /** The reader started it. */
  mine: boolean
}) {
  const router = useRouter()
  const open = call.state === "ringing" || call.state === "active"
  return (
    <div className="mt-1 flex min-h-12 w-fit max-w-full items-center gap-4 rounded-menu bg-muted p-1 px-4 has-[>[data-slot=button]]:pr-1">
      <span className="flex items-center gap-2 font-medium">
        <PhoneIcon className="size-4 shrink-0" />
        {says(call, mine)}
        {call.recording && "，錄影中"}
      </span>
      {open && call.in_call.length > 0 && (
        <AvatarStack
          people={call.in_call.map((p) => ({
            id: p.id,
            name: p.display_name,
            image: avatarSrc(p.id, p.avatar),
          }))}
        />
      )}
      {open && canJoin && (
        <Button
          variant="outline"
          onClick={() => {
            wantCall(call.id)
            router.push(openCall(call.channel_id, call.id), { scroll: false })
          }}
        >
          加入
        </Button>
      )}
      {!open && call.recorded && (
        <Button
          variant="outline"
          render={
            <Link
              href={`/chat/${call.channel_id}?recording=${call.id}`}
              scroll={false}
            />
          }
          nativeButton={false}
        >
          看錄影
        </Button>
      )}
    </div>
  )
}
