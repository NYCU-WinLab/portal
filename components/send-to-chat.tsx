import { MessageSquareShareIcon } from "lucide-react"
import Link from "next/link"

import { buttonVariants } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { type Ref, sendToChat } from "@/lib/chat/refs"

// An object page's way into chat: pick a conversation and send the object's
// card, which each reader sees with their own permissions (issue 662).
export function SendToChat({ card }: { card: Ref }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            href={sendToChat(card)}
            aria-label="傳到聊天室"
            className={buttonVariants({ variant: "outline", size: "icon" })}
          />
        }
      >
        <MessageSquareShareIcon />
      </TooltipTrigger>
      <TooltipContent>傳到聊天室</TooltipContent>
    </Tooltip>
  )
}
