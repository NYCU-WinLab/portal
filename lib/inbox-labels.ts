// Task statuses as members see them, shared by the actions and the pages
// (a client component cannot import an action module).
export const taskStatuses = [
  "open",
  "doing",
  "blocked",
  "done",
  "cancelled",
] as const
export type TaskStatus = (typeof taskStatuses)[number]
export const taskStatusLabel: Record<TaskStatus, string> = {
  open: "待辦",
  doing: "進行中",
  blocked: "卡住",
  done: "完成",
  cancelled: "取消",
}
