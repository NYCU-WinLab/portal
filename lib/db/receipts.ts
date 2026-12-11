import { sql } from "drizzle-orm"
import {
  check,
  customType,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "@/lib/db/auth-schema"
import { mailOutbox } from "@/lib/db/mail"

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" })

// Reimbursement, receipts admins only, in three parts:
//   claims    one batch sent for review: its status, the account the money
//             goes into and the assistant handling it
//   expenses  one thing paid for, in its own currency; amount_twd is what
//             the lab pays back (for a card charge, from the card statement).
//             No claim means not yet claimed (未請款).
//   receipts  the files: a receipt proves expenses (receipt_expenses); a
//             card statement or a merged invoice covers a whole claim.

export const claims = pgTable(
  "claims",
  {
    id: uuid().defaultRandom().primaryKey(),
    status: text().default("in_review").notNull(),
    depositAccount: text(),
    /** Who paid, as written on the claim; payers need not be members. */
    payer: text(),
    /** The assistant handling it. */
    handler: text(),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("claims_status", sql`${table.status} in ('in_review', 'approved')`),
    check(
      "claims_deposit_account",
      sql`${table.depositAccount} in ('post', 'esun')`
    ),
  ]
)

export const expenses = pgTable(
  "expenses",
  {
    id: uuid().defaultRandom().primaryKey(),
    item: text().notNull(),
    spentOn: date({ mode: "string" }).notNull(),
    currency: text().default("TWD").notNull(),
    /** In the expense's currency, in cents; null until someone fills it. */
    amountCents: integer(),
    /** Whole NT$ the lab pays back. */
    amountTwd: integer(),
    project: text(),
    payer: text(),
    /** The vendor's invoice number, when it has one. */
    invoiceNo: text(),
    /** The AI or cloud service it pays for (lib/receipts.ts), or none. */
    service: text(),
    claimId: uuid().references(() => claims.id, { onDelete: "set null" }),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.spentOn),
    index().on(table.claimId),
    index().on(table.service),
    uniqueIndex("expenses_invoice_no").on(table.invoiceNo),
    check("expenses_currency", sql`${table.currency} in ('TWD', 'USD')`),
    check(
      "expenses_service",
      sql`${table.service} in ('claude_teams', 'claude_max', 'openai', 'chatgpt', 'openrouter', 'cursor', 'google_cloud', 'google_workspace')`
    ),
    check("expenses_amount", sql`${table.amountCents} >= 0`),
    check("expenses_amount_twd", sql`${table.amountTwd} >= 0`),
  ]
)

// A PDF (photos become PDFs on the way in). mail_id is the notice sent to
// accounting on upload. project, deposit_account and status are the columns
// from before claims; nothing reads them now, and a later migration drops
// them once the move is checked.
export const receipts = pgTable(
  "receipts",
  {
    id: uuid().defaultRandom().primaryKey(),
    name: text().notNull(),
    kind: text().default("receipt").notNull(),
    /** For a card statement or a merged invoice: the claim it covers. */
    claimId: uuid().references(() => claims.id, { onDelete: "set null" }),
    project: text(),
    depositAccount: text(),
    status: text().default("pending").notNull(),
    uploaderId: uuid().references(() => user.id, { onDelete: "set null" }),
    size: integer().notNull(),
    data: bytea().notNull(),
    mailId: uuid().references(() => mailOutbox.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index().on(table.createdAt),
    check(
      "receipts_kind",
      sql`${table.kind} in ('receipt', 'card_statement', 'merged_invoice')`
    ),
    check("receipts_status", sql`${table.status} in ('pending', 'approved')`),
    check(
      "receipts_deposit_account",
      sql`${table.depositAccount} in ('post', 'esun')`
    ),
  ]
)

// Which expenses a receipt proves.
export const receiptExpenses = pgTable(
  "receipt_expenses",
  {
    receiptId: uuid()
      .notNull()
      .references(() => receipts.id, { onDelete: "cascade" }),
    expenseId: uuid()
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.receiptId, table.expenseId] }),
    index().on(table.expenseId),
  ]
)
