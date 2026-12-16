import type { Ref } from "@/lib/chat/refs"
import { unreachable } from "@/lib/offline"

export type ChatMessageInput = {
  channel_id: string
  body: string
  attachment_ids?: string[]
  refs?: Ref[]
  thread_root_id?: string
  thread_title?: string
  /** The same for every try of one message, so it is posted once. */
  client_ref: string
}

export type SendResult = {
  /** What to tell the member; none when it was sent. */
  error?: string
  /** The portal never took or refused it, so it may be sent again later. */
  unsent?: "offline" | "server" | "signed-out"
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Sends a chat message. A deploy stops the portal for some seconds: it
 * tries again for about 10 before giving up. Never throws. */
export async function sendMessage(
  input: ChatMessageInput,
  waits = [1000, 2000, 3000, 4000]
): Promise<SendResult> {
  for (let tries = 0; ; tries++) {
    let failed: SendResult
    try {
      const answer = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        // Signed out, the portal redirects to /sign-in.
        redirect: "manual",
      })
      // Read whole, or the browser counts the request as broken off.
      const said = await answer.json().catch(() => ({}))
      if (answer.ok) return {}
      if (answer.type === "opaqueredirect" || answer.status === 401)
        return {
          error: "登入已過期，在新分頁登入後再按一次送出",
          unsent: "signed-out",
        }
      if (answer.status < 500)
        return { error: said.error ?? "訊息送不出去，重新整理後再試" }
      failed = {
        error: "Portal 暫時沒有回應，內容還在，請稍後再按一次送出",
        unsent: "server",
      }
    } catch (error) {
      failed = {
        error: "連不上 Portal，內容還在，有網路後再按一次送出",
        unsent: unreachable(error) ? "offline" : "server",
      }
    }
    // A 502 came over the network, whatever the browser says of it.
    const offline = failed.unsent === "offline" && !navigator.onLine
    if (offline || tries >= waits.length) return failed
    await pause(waits[tries])
  }
}
