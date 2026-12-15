import { redirect } from "next/navigation"

// Agents are a tab of the chat settings page now.
export default function AgentsPage() {
  redirect("/inbox/settings?tab=agent")
}
