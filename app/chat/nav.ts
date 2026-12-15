export const chatPage = {
  label: "Chat",
  href: "/chat",
  tip: "頻道、私訊、工作與 agent",
}

// Tasks are threads with a status, so they are a filter of the list on
// /chat (?show=tasks), not a page of their own.
// One entry: the Chat crumb goes back to the list, and agents are a tab of
// the settings page.
export const chatNav = [
  {
    label: "設定",
    href: "/inbox/settings",
    tip: "通知、agent、Webhook 與封鎖",
  },
]
