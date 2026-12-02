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
