"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

/** Where a conversation is shown: on its page, or in the chat window over
 * another page (chat-window). What is inside asks the place to read the
 * conversation again or to go somewhere, never the router: over another page
 * that would refresh and leave the wrong one. */
type ChatPlace = {
  /** Reads what is shown again. */
  refresh: () => void
  /** Settles once a change just made shows. The page has it with the
   * answer of the server action; the window reads it. */
  settled: () => Promise<void> | void
  /** Goes to an address in chat. */
  go: (href: string) => void
  /** It has the whole window, so a file may be dropped anywhere. */
  page: boolean
}

const ChatPlaceContext = React.createContext<ChatPlace | null>(null)

const now = () => {}

export const ChatPlaceProvider = ChatPlaceContext.Provider

export function useChatPlace(): ChatPlace {
  const own = React.useContext(ChatPlaceContext)
  const router = useRouter()
  return React.useMemo(
    () =>
      own ?? {
        refresh: () => router.refresh(),
        settled: now,
        go: (href) => router.push(href, { scroll: false }),
        page: true,
      },
    [own, router]
  )
}

export type { ChatPlace }
