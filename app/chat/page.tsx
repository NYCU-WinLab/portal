import { MessagesSquareIcon } from "lucide-react"

import { requireActor } from "@/lib/auth/session"

import { ChatScreen } from "./screen"

export const dynamic = "force-dynamic"

// On a phone this is the list; beside it on a wide screen, an empty pane
// until a channel opens.
export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>
}) {
  const { show } = await searchParams
  const actor = await requireActor("/chat")
  return (
    <ChatScreen
      actor={actor}
      show={show === "tasks" ? "tasks" : "all"}
      view="channels"
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
        <MessagesSquareIcon className="size-8" />
        <p>選一個對話</p>
      </div>
    </ChatScreen>
  )
}
