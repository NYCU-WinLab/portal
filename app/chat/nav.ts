export const chatPage = {
  label: "Chat",
  href: "/chat",
  tip: "頻道、私訊、工作與 agent",
}

// Tasks are threads with a status, so they are a filter of the list on
// /chat (?show=tasks), not a page of their own.
export const chatNav = [
  { label: "對話", href: "/chat", tip: "頻道、私訊與工作" },
  { label: "Agents", href: "/agents", tip: "你的 agent 帳號與金鑰" },
  { label: "設定", href: "/inbox/settings", tip: "通知、寄信、封鎖與 Webhook" },
]
