import type { Expense } from "@/lib/actions/receipts"

type Money = Pick<Expense, "currency" | "amountCents" | "amountTwd">

/** 2026-02-14 as 2026/02/14. */
export const date = (day: string) => day.replaceAll("-", "/")

export const usd = (cents: number | null) =>
  cents === null
    ? ""
    : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`

export const ntd = (amount: number) => `NT$${amount.toLocaleString("en-US")}`

// A USD charge waits for the card statement for its NT$ amount; a TWD
// expense without one was never filled in.
export const twd = (money: Money) =>
  money.amountTwd !== null
    ? ntd(money.amountTwd)
    : money.currency === "USD"
      ? "待帳單"
      : "未填"

/** The amount in the expense's own currency. */
export const amount = (money: Money) =>
  money.currency === "USD" ? usd(money.amountCents) || "未填" : twd(money)

export const twdSum = (items: Money[]) =>
  items.reduce((sum, item) => sum + (item.amountTwd ?? 0), 0)

/** A claim's NT$ total, known once every card statement is in. */
export function totalTwd(items: Money[]) {
  if (items.some((item) => item.amountTwd === null && item.currency === "USD"))
    return "待帳單"
  const total = ntd(twdSum(items))
  return items.some((item) => item.amountTwd === null)
    ? `${total} 起，有金額未填`
    : total
}

export function totalUsd(items: Money[]) {
  const dollars = items.filter((item) => item.currency === "USD")
  return dollars.length
    ? usd(dollars.reduce((sum, item) => sum + (item.amountCents ?? 0), 0))
    : ""
}

export const text = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim()

/** A form's number, or null when left empty. */
export const number = (data: FormData, key: string) => {
  const value = text(data, key)
  return value === "" ? null : Number(value.replaceAll(",", ""))
}
