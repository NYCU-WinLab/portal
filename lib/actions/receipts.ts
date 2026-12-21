import { Refusal } from "./define"
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  notExists,
  sql,
} from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { queueMail } from "@/lib/actions/mail"
import { mailBody } from "@/lib/mail-body"
import { db } from "@/lib/db"
import {
  claims,
  expenses,
  receiptExpenses,
  receipts,
  user,
} from "@/lib/db/schema"
import { processUpload } from "@/lib/pdf-sign"
import {
  type Currency,
  currencies,
  depositAccounts,
  type ExpenseStatus,
  expenseStatuses,
  guessService,
  receiptKinds,
  type ReceiptKind,
  type Service,
  type ServiceGroup,
  serviceGroups,
  services,
} from "@/lib/receipts"
import { todayInTaipei } from "@/lib/rooms/time"

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const id = z.uuid("id 格式不對")

/** Largest file accepted, in bytes. */
export const RECEIPT_FILE_LIMIT = 10 * 1024 * 1024
/** Who hears about every new receipt. */
export const ACCOUNTING = "accounting@winlab.tw"

/** What an admin writes in a reminder mail. */
export const reminderMessage = z
  .string()
  .trim()
  .min(1, "請寫訊息")
  .max(1000, "訊息最多 1000 字")
  .refine((text) => !text.includes("\0"), "訊息含有不能寄的字元")

const status = z.enum(Object.keys(expenseStatuses) as [ExpenseStatus])
const depositAccount = z.enum(Object.keys(depositAccounts) as ["post", "esun"])
const kind = z.enum(Object.keys(receiptKinds) as [ReceiptKind])
const currency = z.enum(Object.keys(currencies) as [Currency])
const service = z.enum(Object.keys(services) as [Service])
const serviceGroup = z.enum(Object.keys(serviceGroups) as [ServiceGroup])
const name = z.string().trim().min(1, "請填名稱").max(200, "名稱最多 200 字")
const day = z.iso.date("日期格式是 YYYY-MM-DD")
// Free text: the projects come and go with the grants, and the list to pick
// from is the projects already used.
const project = z
  .string()
  .trim()
  .max(50, "計畫最多 50 字")
  .nullish()
  .transform((text) => text || null)
const person = z
  .string()
  .trim()
  .max(50, "名字最多 50 字")
  .nullish()
  .transform((text) => text || null)
/** In the expense's currency, e.g. 12.34. */
const amount = z.number().nonnegative("金額不能是負的").max(10_000_000)
const amountTwd = z.number().int("台幣金額是整數").nonnegative().max(10_000_000)

const cents = (value: number) => Math.round(value * 100)

export type Expense = {
  id: string
  item: string
  spentOn: string
  currency: Currency
  amountCents: number | null
  amountTwd: number | null
  project: string | null
  payer: string | null
  invoiceNo: string | null
  service: Service | null
  claimId: string | null
  status: ExpenseStatus
  receipts: { id: string; name: string }[]
}

export type Claim = {
  id: string
  status: Exclude<ExpenseStatus, "draft">
  depositAccount: "post" | "esun" | null
  payer: string | null
  handler: string | null
  expenses: Omit<Expense, "receipts" | "claimId" | "status">[]
  documents: { id: string; name: string; kind: ReceiptKind }[]
}

export type Receipt = {
  id: string
  name: string
  kind: ReceiptKind
  size: number
  uploader: string | null
  createdAt: Date
  claimId: string | null
  expenseCount: number
}

const expenseFields = {
  id: expenses.id,
  item: expenses.item,
  spentOn: expenses.spentOn,
  currency: expenses.currency,
  amountCents: expenses.amountCents,
  amountTwd: expenses.amountTwd,
  project: expenses.project,
  payer: expenses.payer,
  invoiceNo: expenses.invoiceNo,
  service: expenses.service,
}

// ------------------------------------------------------------------ claims

/**
 * Puts expenses into a claim with this status and deposit account: an open
 * one (in review, no card statement or merged invoice on it yet) that
 * already holds an expense of the same project and payer, or a new one. An
 * approved claim is paid and takes no more expenses. Moving one expense
 * never changes the status of the others it leaves behind.
 */
async function placeInClaim(
  tx: Tx,
  expenseIds: string[],
  to: Exclude<ExpenseStatus, "draft">,
  account: "post" | "esun" | null
) {
  if (expenseIds.length === 0) return
  const [first] = await tx
    .select({ project: expenses.project, payer: expenses.payer })
    .from(expenses)
    .where(eq(expenses.id, expenseIds[0]))
  if (!first) throw new Refusal("找不到這筆支出")
  const sibling = tx
    .select({ one: sql`1` })
    .from(expenses)
    .where(
      and(
        eq(expenses.claimId, claims.id),
        sql`${expenses.project} is not distinct from ${first.project}`,
        sql`${expenses.payer} is not distinct from ${first.payer}`
      )
    )
  const covered = tx
    .select({ one: sql`1` })
    .from(receipts)
    .where(eq(receipts.claimId, claims.id))
  const [open] = await tx
    .select({ id: claims.id })
    .from(claims)
    .where(
      and(
        eq(claims.status, "in_review"),
        sql`${claims.depositAccount} is not distinct from ${account}`,
        sql`exists (${sibling})`,
        notExists(covered)
      )
    )
    .orderBy(desc(claims.createdAt))
    .limit(1)
  const claimId =
    (to === "in_review" ? open?.id : undefined) ??
    (
      await tx
        .insert(claims)
        .values({
          status: to,
          depositAccount: account,
          payer: first.payer,
        })
        .returning({ id: claims.id })
    )[0].id
  await tx
    .update(expenses)
    .set({ claimId, updatedAt: sql`now()` })
    .where(inArray(expenses.id, expenseIds))
}

/**
 * Serializes every reimbursement write. Claims are matched and pruned by
 * reading other rows, so two writes at once could undo each other (a
 * prune deleting the claim an upload just joined); admins write rarely, so
 * one lock costs nothing.
 */
async function lockReceipts(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('receipts'))`)
}

/** Removes claims left with no expense and no file. */
async function pruneClaims(tx: Tx) {
  await tx
    .delete(claims)
    .where(
      and(
        notExists(
          tx.select().from(expenses).where(eq(expenses.claimId, claims.id))
        ),
        notExists(
          tx.select().from(receipts).where(eq(receipts.claimId, claims.id))
        )
      )
    )
}

async function setExpenseStatus(tx: Tx, expenseId: string, to: ExpenseStatus) {
  const [row] = await tx
    .select({
      claimId: expenses.claimId,
      status: claims.status,
      account: claims.depositAccount,
    })
    .from(expenses)
    .leftJoin(claims, eq(claims.id, expenses.claimId))
    .where(eq(expenses.id, expenseId))
  if (!row) throw new Refusal("找不到這筆支出")
  if ((row.status ?? "draft") === to) return
  if (to === "draft")
    await tx
      .update(expenses)
      .set({ claimId: null, updatedAt: sql`now()` })
      .where(eq(expenses.id, expenseId))
  // The expense keeps the account its claim pays into.
  else
    await placeInClaim(
      tx,
      [expenseId],
      to,
      row.account as "post" | "esun" | null
    )
  await pruneClaims(tx)
}

// ------------------------------------------------------------------ queries

export const listExpenses = defineAction({
  name: "list_expenses",
  admin: "receipts",
  title: "支出",
  description:
    "Reimbursable expenses, for receipts admins only, newest first: what was bought (item), the day, the amount in its own currency (amountCents, TWD or USD) and amountTwd (the NT$ paid back; for a USD card charge it comes from the card statement and is null until then), funding project, payer, service (the AI or cloud service it pays for, or null) and status: draft (未請款, in no claim), in_review (審核中) or approved (完成), taken from its claim. Also returns every project used so far and the NT$ total of the expenses listed (totalTwd, with how many have no NT$ amount yet). status, project, service and group (ai = AI, cloud = 雲端: every service in it) filter the list.",
  kind: "query",
  input: z.object({
    status: status.optional(),
    project: z.string().trim().min(1).optional(),
    service: service.optional(),
    group: serviceGroup.optional(),
  }),
  run: async (actor, filter) => {
    const inGroup = filter.group
      ? (Object.keys(services) as Service[]).filter(
          (key) => services[key].group === filter.group
        )
      : null
    const statusOf = sql<ExpenseStatus>`coalesce(${claims.status}, 'draft')`
    const [rows, projects] = await Promise.all([
      db
        .select({
          ...expenseFields,
          claimId: expenses.claimId,
          status: statusOf,
        })
        .from(expenses)
        .leftJoin(claims, eq(claims.id, expenses.claimId))
        .where(
          and(
            filter.status ? sql`${statusOf} = ${filter.status}` : undefined,
            filter.project ? eq(expenses.project, filter.project) : undefined,
            filter.service ? eq(expenses.service, filter.service) : undefined,
            inGroup ? inArray(expenses.service, inGroup) : undefined
          )
        )
        .orderBy(desc(expenses.spentOn), desc(expenses.createdAt)),
      db
        .selectDistinct({ project: expenses.project })
        .from(expenses)
        .where(isNotNull(expenses.project))
        .orderBy(asc(expenses.project)),
    ])
    const links = rows.length
      ? await db
          .select({
            expenseId: receiptExpenses.expenseId,
            id: receipts.id,
            name: receipts.name,
          })
          .from(receiptExpenses)
          .innerJoin(receipts, eq(receipts.id, receiptExpenses.receiptId))
          .where(
            inArray(
              receiptExpenses.expenseId,
              rows.map((row) => row.id)
            )
          )
      : []
    return {
      expenses: rows.map((row) => ({
        ...row,
        receipts: links
          .filter((link) => link.expenseId === row.id)
          .map(({ id, name }) => ({ id, name })),
      })) as Expense[],
      projects: projects.map((row) => row.project as string),
      totalTwd: rows.reduce((sum, row) => sum + (row.amountTwd ?? 0), 0),
      withoutTwd: rows.filter((row) => row.amountTwd === null).length,
    }
  },
})

export const listClaims = defineAction({
  name: "list_claims",
  admin: "receipts",
  title: "請款",
  description:
    "Reimbursement claims, for receipts admins only: each is a batch of expenses sent for review together, with its status (in_review = 審核中, approved = 完成), deposit account (post = 郵局, esun = 玉山), payer, handler (the assistant), its expenses and the card statements or merged invoices covering it. Expenses in no claim are draft; see list_expenses.",
  kind: "query",
  input: z.object({}),
  run: async () => {
    const [rows, items, files] = await Promise.all([
      db.select().from(claims).orderBy(desc(claims.createdAt)),
      db
        .select({ ...expenseFields, claimId: expenses.claimId })
        .from(expenses)
        .where(isNotNull(expenses.claimId))
        .orderBy(desc(expenses.spentOn)),
      db
        .select({
          id: receipts.id,
          name: receipts.name,
          kind: receipts.kind,
          claimId: receipts.claimId,
        })
        .from(receipts)
        .where(isNotNull(receipts.claimId)),
    ])
    return {
      claims: rows.map((claim) => ({
        id: claim.id,
        status: claim.status,
        depositAccount: claim.depositAccount,
        payer: claim.payer,
        handler: claim.handler,
        expenses: items
          .filter((item) => item.claimId === claim.id)
          .map(({ claimId, ...item }) => (void claimId, item)),
        documents: files
          .filter((file) => file.claimId === claim.id)
          .map(({ claimId, ...file }) => (void claimId, file)),
      })) as Claim[],
    }
  },
})

export const listReceipts = defineAction({
  name: "list_receipts",
  admin: "receipts",
  title: "收據",
  description:
    "Reimbursement files, for receipts admins only, newest first: kind receipt (proves its own expenses), card_statement or merged_invoice (covers a whole claim, claimId), with uploader, file size and how many expenses it covers.",
  kind: "query",
  // Strict: an old client's status or project filter is refused, not dropped.
  input: z.strictObject({ kind: kind.optional() }),
  run: async (actor, filter) => {
    const proved = db
      .select({ n: sql<number>`count(*)::int` })
      .from(receiptExpenses)
      .where(eq(receiptExpenses.receiptId, receipts.id))
    const inClaim = db
      .select({ n: sql<number>`count(*)::int` })
      .from(expenses)
      .where(eq(expenses.claimId, receipts.claimId))
    const rows = await db
      .select({
        id: receipts.id,
        name: receipts.name,
        kind: receipts.kind,
        size: receipts.size,
        uploader: user.name,
        createdAt: receipts.createdAt,
        claimId: receipts.claimId,
        expenseCount: sql<number>`case when ${receipts.kind} = 'receipt' then (${proved}) else (${inClaim}) end`,
      })
      .from(receipts)
      .leftJoin(user, eq(user.id, receipts.uploaderId))
      .where(filter.kind ? eq(receipts.kind, filter.kind) : undefined)
      .orderBy(desc(receipts.createdAt))
    return { receipts: rows as Receipt[] }
  },
})

export const getReceiptFile = defineAction({
  name: "get_receipt_file",
  admin: "receipts",
  title: "下載收據",
  description:
    "One receipt's PDF as base64 with a filename made from its name, for receipts admins only.",
  kind: "query",
  input: z.object({ id }),
  run: async (actor, { id }) => {
    const [row] = await db
      .select({ name: receipts.name, data: receipts.data })
      .from(receipts)
      .where(eq(receipts.id, id))
    if (!row) throw new Refusal("找不到這張收據")
    return {
      filename: `${row.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")}.pdf`,
      contentType: "application/pdf",
      base64: row.data.toString("base64"),
    }
  },
})

// ------------------------------------------------------------------ writes

export const uploadReceipt = defineAction({
  name: "upload_receipt",
  admin: "receipts",
  title: "上傳收據",
  description: `Uploads one file, for receipts admins only: a PDF or JPEG as base64 (a JPEG becomes a one-page PDF; convert PNGs to JPEG first), up to ${RECEIPT_FILE_LIMIT / 1024 / 1024} MB. kind receipt (the default) also records the expense it proves: name is the item, amount is in currency (TWD default, or USD), project the funding project (reuse one from list_expenses). A TWD receipt goes to review (審核中) at once into a claim with depositAccount (post = 郵局, esun = 玉山, required) and accounting is mailed a notice; a USD receipt stays draft (未請款) until its card statement gives the NT$ amount. expenseId (from list_expenses) adds the file to an expense already recorded, with no mail. kind card_statement or merged_invoice attaches to claimId (from list_claims). Ask the member for name, amount, project and account when not given; never invent them.`,
  kind: "mutation",
  confirm: true,
  input: z.object({
    name,
    kind: kind.default("receipt"),
    contentType: z.enum(["application/pdf", "image/jpeg"], "只收 PDF 和 JPG"),
    base64: z.base64("檔案要是 base64"),
    spentOn: day.optional(),
    currency: currency.default("TWD"),
    amount: amount.optional(),
    project,
    depositAccount: depositAccount.optional(),
    claimId: id.optional(),
    expenseId: id.optional(),
  }),
  run: async (actor, input) => {
    const isReceipt = input.kind === "receipt"
    // A receipt for an expense already recorded only adds the file.
    const attach = isReceipt && input.expenseId !== undefined
    const toReview = isReceipt && !attach && input.currency === "TWD"
    if (toReview && !input.depositAccount) throw new Refusal("請選存入帳戶")
    if (!isReceipt && !input.claimId) throw new Refusal("請選請款")
    const raw = Buffer.from(input.base64, "base64")
    if (raw.length > RECEIPT_FILE_LIMIT)
      throw new Refusal(
        `檔案最大 ${RECEIPT_FILE_LIMIT / 1024 / 1024} MB，這個 ${(raw.length / 1024 / 1024).toFixed(1)} MB`
      )
    // Converting and checking the file happen in the PDF worker.
    const { bytes } = await processUpload({
      file: new Uint8Array(raw),
      contentType: input.contentType,
      maxBytes: RECEIPT_FILE_LIMIT,
      signature: null,
    })
    const data = Buffer.from(bytes)
    const [uploader] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId))
    return db.transaction(async (tx) => {
      await lockReceipts(tx)
      if (input.claimId) {
        const [claim] = await tx
          .select({ id: claims.id })
          .from(claims)
          .where(eq(claims.id, input.claimId))
        if (!claim) throw new Refusal("找不到這筆請款")
      }
      if (attach) {
        const [expense] = await tx
          .select({ id: expenses.id })
          .from(expenses)
          .where(eq(expenses.id, input.expenseId!))
        if (!expense) throw new Refusal("找不到這筆支出")
      }
      const mailId = toReview
        ? await queueMail(tx, {
            kind: "receipt_uploaded",
            to: [ACCOUNTING],
            subject: `[WinLab 收據] ${input.name}`,
            ...mailBody({
              title: input.name,
              paragraphs: [`${uploader?.name ?? "有人"}上傳了一張收據。`],
              rows: [
                ["計畫", input.project ?? "未填"],
                ["存入", depositAccounts[input.depositAccount!]],
              ],
              action: {
                label: "查看收據",
                url: `${process.env.BETTER_AUTH_URL}/receipts`,
              },
            }),
          })
        : null
      const [created] = await tx
        .insert(receipts)
        .values({
          name: input.name,
          kind: input.kind,
          claimId: isReceipt ? null : input.claimId,
          uploaderId: actor.userId,
          size: data.length,
          data,
          mailId,
        })
        .returning({ id: receipts.id, name: receipts.name })
      if (!created) throw new Error("receipt insert returned nothing")
      if (!isReceipt) return { ...created, expenseId: null }
      if (attach) {
        await tx
          .insert(receiptExpenses)
          .values({ receiptId: created.id, expenseId: input.expenseId! })
        return { ...created, expenseId: input.expenseId! }
      }
      const [expense] = await tx
        .insert(expenses)
        .values({
          item: input.name,
          spentOn: input.spentOn ?? todayInTaipei(),
          currency: input.currency,
          amountCents: input.amount === undefined ? null : cents(input.amount),
          amountTwd:
            input.currency === "TWD" && input.amount !== undefined
              ? Math.round(input.amount)
              : null,
          project: input.project,
          payer: uploader?.name ?? null,
          service: guessService(input.name),
          createdBy: actor.userId,
        })
        .returning({ id: expenses.id })
      await tx
        .insert(receiptExpenses)
        .values({ receiptId: created.id, expenseId: expense.id })
      if (toReview)
        await placeInClaim(
          tx,
          [expense.id],
          "in_review",
          input.depositAccount ?? null
        )
      return { ...created, expenseId: expense.id }
    })
  },
})

export const addExpense = defineAction({
  name: "add_expense",
  admin: "receipts",
  title: "新增支出",
  description:
    "Records one expense without a file, for receipts admins only, as draft (未請款): item, day spent (spentOn), currency (TWD or USD) and amount in it, amountTwd (whole NT$, for a USD charge from the card statement), project, payer, the vendor's invoiceNo (unique; the same number again is refused) and service (the AI or cloud service; left out, it is guessed from how item starts, e.g. Claude ... is claude_teams). Use upload_receipt instead when there is a file.",
  kind: "mutation",
  additive: true,
  input: z.object({
    item: name,
    spentOn: day,
    currency: currency.default("TWD"),
    amount: amount.optional(),
    amountTwd: amountTwd.optional(),
    project,
    payer: person,
    invoiceNo: z.string().trim().min(1).max(50).optional(),
    service: service.optional(),
  }),
  run: async (actor, input) => {
    if (input.invoiceNo) {
      const [taken] = await db
        .select({ id: expenses.id })
        .from(expenses)
        .where(eq(expenses.invoiceNo, input.invoiceNo))
      if (taken) throw new Refusal(`Invoice ${input.invoiceNo} 已經記過了`)
    }
    const [created] = await db
      .insert(expenses)
      .values({
        item: input.item,
        spentOn: input.spentOn,
        currency: input.currency,
        amountCents: input.amount === undefined ? null : cents(input.amount),
        amountTwd:
          input.amountTwd ??
          (input.currency === "TWD" && input.amount !== undefined
            ? Math.round(input.amount)
            : null),
        project: input.project,
        payer: input.payer,
        invoiceNo: input.invoiceNo ?? null,
        service: input.service ?? guessService(input.item),
        createdBy: actor.userId,
      })
      .returning({ id: expenses.id })
    return created
  },
})

export const updateExpense = defineAction({
  name: "update_expense",
  admin: "receipts",
  title: "修改支出",
  description:
    "Changes one expense, for receipts admins only; fields left out stay as they are. amount is in the expense's currency; amountTwd is whole NT$ (null clears it). status moves only this expense: draft (未請款) takes it out of its claim; in_review (審核中) or approved (完成) puts it into an open claim with that status, the same project and payer, or a new one. service sets the AI or cloud service it pays for (null: none). To change a whole claim use update_claim.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    id,
    item: name.optional(),
    spentOn: day.optional(),
    amount: amount.nullish(),
    amountTwd: amountTwd.nullish(),
    project: project.optional(),
    payer: person.optional(),
    service: service.nullish(),
    status: status.optional(),
  }),
  run: async (actor, { id, status: to, amount, amountTwd, ...changes }) =>
    db.transaction(async (tx) => {
      await lockReceipts(tx)
      const [row] = await tx
        .select({ currency: expenses.currency })
        .from(expenses)
        .where(eq(expenses.id, id))
      if (!row) throw new Refusal("找不到這筆支出")
      const money: Partial<typeof expenses.$inferInsert> = {}
      if (amount !== undefined) {
        money.amountCents = amount === null ? null : cents(amount)
        if (row.currency === "TWD")
          money.amountTwd = amount === null ? null : Math.round(amount)
      }
      if (amountTwd !== undefined) money.amountTwd = amountTwd
      await tx
        .update(expenses)
        .set({ ...changes, ...money, updatedAt: sql`now()` })
        .where(eq(expenses.id, id))
      if (to) await setExpenseStatus(tx, id, to)
      return { id }
    }),
})

export const remindUploader = defineAction({
  name: "remind_expense_uploader",
  admin: "receipts",
  title: "提醒上傳人",
  description:
    "Emails whoever added one expense (the member who created it, else the one who uploaded its first receipt), for receipts admins only: message is written by the caller, say what may be missing. The mail copies accounting@winlab.tw and replies go to the caller. Refused when the expense has no member behind it, such as an imported one. Sends every time it runs; it keeps no reminder history.",
  kind: "mutation",
  confirm: true,
  input: z.object({
    expenseId: id,
    message: reminderMessage,
  }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      const [expense] = await tx
        .select({ item: expenses.item, createdBy: expenses.createdBy })
        .from(expenses)
        .where(eq(expenses.id, input.expenseId))
      if (!expense) throw new Refusal("找不到這筆支出")
      const [firstFile] = await tx
        .select({ uploaderId: receipts.uploaderId })
        .from(receiptExpenses)
        .innerJoin(receipts, eq(receipts.id, receiptExpenses.receiptId))
        .where(eq(receiptExpenses.expenseId, input.expenseId))
        .orderBy(asc(receipts.createdAt))
        .limit(1)
      const memberId = expense.createdBy ?? firstFile?.uploaderId
      if (!memberId) throw new Refusal("這筆支出沒有對應的成員，無法寄信")
      const [[to], [sender]] = await Promise.all([
        tx
          .select({ email: user.email })
          .from(user)
          .where(eq(user.id, memberId)),
        tx
          .select({ name: user.name, email: user.email })
          .from(user)
          .where(eq(user.id, actor.userId)),
      ])
      if (!to) throw new Refusal("找不到這位成員")
      await queueMail(tx, {
        to: [to.email],
        cc: [ACCOUNTING],
        kind: "receipt_reminder",
        replyTo: sender?.email,
        subject: `[WinLab 收據] ${expense.item}`,
        ...mailBody({
          title: expense.item,
          paragraphs: [`${sender?.name ?? "管理員"}留言：`, input.message],
          action: {
            label: "查看收據",
            url: `${process.env.BETTER_AUTH_URL ?? "https://portal.winlab.tw"}/receipts`,
          },
        }),
      })
      return { id: input.expenseId }
    }),
})

export const deleteExpense = defineAction({
  name: "delete_expense",
  admin: "receipts",
  title: "刪除支出",
  description:
    "Deletes one expense, for receipts admins only, with any receipt file that proves nothing else.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ id }),
  run: async (actor, { id }) =>
    db.transaction(async (tx) => {
      await lockReceipts(tx)
      const files = await tx
        .select({ id: receiptExpenses.receiptId })
        .from(receiptExpenses)
        .where(eq(receiptExpenses.expenseId, id))
      const [removed] = await tx
        .delete(expenses)
        .where(eq(expenses.id, id))
        .returning({ id: expenses.id })
      if (!removed) throw new Refusal("找不到這筆支出")
      if (files.length)
        await tx.delete(receipts).where(
          and(
            inArray(
              receipts.id,
              files.map((file) => file.id)
            ),
            notExists(
              tx
                .select()
                .from(receiptExpenses)
                .where(eq(receiptExpenses.receiptId, receipts.id))
            )
          )
        )
      await pruneClaims(tx)
      return removed
    }),
})

export const createClaim = defineAction({
  name: "create_claim",
  admin: "receipts",
  title: "送出請款",
  description:
    "Sends chosen draft expenses (未請款, in no claim) for review as one new claim, for receipts admins only: expenseIds from list_expenses. An expense already in a claim is refused; move it with update_expense or update_claim. status in_review (審核中, the default) or approved (完成, for a claim already paid). depositAccount: post = 郵局, esun = 玉山. payer defaults to the payer of the first id in expenseIds; handler is the assistant handling it.",
  kind: "mutation",
  additive: true,
  input: z.object({
    expenseIds: z.array(id).min(1, "請選支出").max(200),
    status: z.enum(["in_review", "approved"]).default("in_review"),
    depositAccount: depositAccount.nullish(),
    payer: person,
    handler: person,
  }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      await lockReceipts(tx)
      const found = await tx
        .select({
          id: expenses.id,
          payer: expenses.payer,
          claimId: expenses.claimId,
        })
        .from(expenses)
        .where(inArray(expenses.id, input.expenseIds))
      if (found.length !== new Set(input.expenseIds).size)
        throw new Refusal("有支出找不到")
      // Only adds: taking an expense out of another claim could empty it.
      if (found.some((expense) => expense.claimId !== null))
        throw new Refusal("只能送出未請款的支出")
      const first = found.find((expense) => expense.id === input.expenseIds[0])
      const [claim] = await tx
        .insert(claims)
        .values({
          status: input.status,
          depositAccount: input.depositAccount ?? null,
          payer: input.payer ?? first?.payer ?? null,
          handler: input.handler,
        })
        .returning({ id: claims.id })
      await tx
        .update(expenses)
        .set({ claimId: claim.id, updatedAt: sql`now()` })
        .where(inArray(expenses.id, input.expenseIds))
      return claim
    }),
})

export const updateClaim = defineAction({
  name: "update_claim",
  admin: "receipts",
  title: "修改請款",
  description:
    "Changes one claim, for receipts admins only; fields left out stay as they are. status in_review (審核中) or approved (完成) applies to every expense in it; draft (未請款) withdraws it: its expenses go back to draft and the claim is removed, unless a card statement or merged invoice is on it. depositAccount: post = 郵局, esun = 玉山. handler is the assistant handling it.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    id,
    status: status.optional(),
    depositAccount: depositAccount.nullish(),
    payer: person.optional(),
    handler: person.optional(),
  }),
  run: async (actor, { id, status: to, ...changes }) =>
    db.transaction(async (tx) => {
      await lockReceipts(tx)
      const [claim] = await tx
        .select({ id: claims.id })
        .from(claims)
        .where(eq(claims.id, id))
      if (!claim) throw new Refusal("找不到這筆請款")
      if (to === "draft") {
        await tx
          .update(expenses)
          .set({ claimId: null, updatedAt: sql`now()` })
          .where(eq(expenses.claimId, id))
        // A claim with a card statement stays, so the file is not lost.
        await pruneClaims(tx)
        return { id, status: to }
      }
      await tx
        .update(claims)
        .set({ ...changes, ...(to && { status: to }), updatedAt: sql`now()` })
        .where(eq(claims.id, id))
      return { id, status: to }
    }),
})

export const updateReceipt = defineAction({
  name: "update_receipt",
  admin: "receipts",
  title: "修改收據",
  description:
    "Renames a file, for receipts admins only, or moves a card statement or merged invoice to another claim (claimId). The file itself cannot change: delete and upload again.",
  kind: "mutation",
  idempotent: true,
  // Strict: an old client's status or project change is refused, not dropped.
  input: z.strictObject({
    id,
    name: name.optional(),
    claimId: id.optional(),
  }),
  run: async (actor, { id, ...changes }) =>
    db.transaction(async (tx) => {
      await lockReceipts(tx)
      const [row] = await tx
        .select({ kind: receipts.kind })
        .from(receipts)
        .where(eq(receipts.id, id))
      if (!row) throw new Refusal("找不到這張收據")
      if (changes.claimId && row.kind === "receipt")
        throw new Refusal("收據跟著支出走，不掛在請款上")
      if (changes.claimId) {
        const [claim] = await tx
          .select({ id: claims.id })
          .from(claims)
          .where(eq(claims.id, changes.claimId))
        if (!claim) throw new Refusal("找不到這筆請款")
      }
      await tx
        .update(receipts)
        .set({ ...changes, updatedAt: sql`now()` })
        .where(eq(receipts.id, id))
      await pruneClaims(tx)
      return { id }
    }),
})

export const deleteReceipt = defineAction({
  name: "delete_receipt",
  admin: "receipts",
  title: "刪除收據",
  description:
    "Deletes one file, for receipts admins only; the expenses it proved stay. The notice already mailed to accounting stays sent.",
  kind: "mutation",
  confirm: true,
  idempotent: true,
  input: z.object({ id }),
  run: async (actor, { id }) =>
    db.transaction(async (tx) => {
      await lockReceipts(tx)
      const [removed] = await tx
        .delete(receipts)
        .where(eq(receipts.id, id))
        .returning({ id: receipts.id })
      if (!removed) throw new Refusal("找不到這張收據")
      await pruneClaims(tx)
      return removed
    }),
})
