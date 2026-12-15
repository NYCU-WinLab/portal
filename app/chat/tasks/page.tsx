import { redirect } from "next/navigation"

// Tasks are threads with a status: the My tasks filter of the list on /chat.
export default function TasksPage() {
  redirect("/chat?show=tasks")
}
