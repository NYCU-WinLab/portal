import { redirect } from "next/navigation"

// The inbox lives in chat (issue 497): its threads are in the direct
// messages and channels on /chat, its tasks on /chat/tasks.
export default function InboxPage() {
  redirect("/chat")
}
