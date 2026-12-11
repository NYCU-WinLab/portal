// Labels shared by the receipts actions and pages.
export const expenseStatuses = {
  draft: "未請款",
  in_review: "審核中",
  approved: "完成",
} as const
export const depositAccounts = { post: "郵局", esun: "玉山" } as const
export const receiptKinds = {
  receipt: "收據",
  card_statement: "信用卡帳單",
  merged_invoice: "合併 Invoice",
} as const
export const currencies = { TWD: "台幣", USD: "美元" } as const

export type ExpenseStatus = keyof typeof expenseStatuses
export type ReceiptKind = keyof typeof receiptKinds
export type Currency = keyof typeof currencies

// The AI and cloud services the lab pays for, one per tab of the
// reimbursement sheet, in two groups. prefix is how an expense's name starts
// when it is for that service; the first match wins, so the longer prefix of
// a shared start comes first.
export const serviceGroups = { ai: "AI", cloud: "雲端" } as const
export type ServiceGroup = keyof typeof serviceGroups

export const services = {
  claude_teams: { label: "Claude Teams", group: "ai" },
  claude_max: { label: "Claude Max", group: "ai" },
  openai: { label: "OpenAI API", group: "ai" },
  chatgpt: { label: "ChatGPT", group: "ai" },
  openrouter: { label: "OpenRouter", group: "ai" },
  cursor: { label: "Cursor", group: "ai" },
  google_cloud: { label: "Google Cloud", group: "cloud" },
  google_workspace: { label: "Google Workspace", group: "cloud" },
} as const satisfies Record<string, { label: string; group: ServiceGroup }>
export type Service = keyof typeof services

const servicePrefixes: [string, Service][] = [
  ["claude max", "claude_max"],
  ["claude", "claude_teams"],
  ["chatgpt", "chatgpt"],
  ["openai", "openai"],
  ["openrouter", "openrouter"],
  ["cursor", "cursor"],
  ["google cloud", "google_cloud"],
  ["gcp", "google_cloud"],
  ["google workspace", "google_workspace"],
]

/** The service an expense is for, guessed from the start of its name. */
export function guessService(item: string): Service | null {
  const name = item.trim().toLowerCase()
  return (
    servicePrefixes.find(([prefix]) => name.startsWith(prefix))?.[1] ?? null
  )
}
