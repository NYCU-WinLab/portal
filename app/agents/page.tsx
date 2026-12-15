import { redirect } from "next/navigation"

// Agents are a section of the chat settings page now.
export default function AgentsPage() {
  redirect("/inbox/settings#agents")
}
