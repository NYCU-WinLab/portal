import { redirect } from "next/navigation"

// Tasks are threads with a status: the 工作 filter of the list on /chat.
export default function TasksPage() {
  redirect("/chat?show=tasks")
}
