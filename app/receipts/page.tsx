import { Suspense } from "react"

import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
} from "@/components/focus"
import { NumberTicker } from "@/components/ui/number-ticker"
import { PageHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { requireAdminPage } from "@/lib/actions/authz"
import { runAction } from "@/lib/actions/define"
import { listClaims, listExpenses, listReceipts } from "@/lib/actions/receipts"
import { requireActor } from "@/lib/auth/session"

import { ClaimList } from "./claim-list"
import { ExpenseList } from "./expense-list"
import { twdSum } from "./format"
import { receiptsPage } from "./nav"
import { Upload } from "./upload"

export const dynamic = "force-dynamic"

const day = (date: Date) =>
  date
    .toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" })
    .replaceAll("-", "/")

export default async function ReceiptsPage() {
  const actor = await requireActor("/receipts")
  await requireAdminPage(actor, "receipts")
  const [{ expenses, projects }, { claims }, { receipts }] = await Promise.all([
    runAction(listExpenses, actor, {}),
    runAction(listClaims, actor, {}),
    runAction(listReceipts, actor, {}),
  ])
  const review = expenses.filter((expense) => expense.status === "in_review")
  const fileDetails = Object.fromEntries(
    receipts.map((file) => [
      file.id,
      `${file.uploader ?? "有人"} 上傳於 ${day(file.createdAt)}`,
    ])
  )

  return (
    <PortalShell page={receiptsPage}>
      <div className="flex flex-col gap-12">
        <PageHeader
          title="收據"
          actions={<Upload projects={projects} claims={claims} />}
        />
        <Focus>
          <FocusLabel>待審核</FocusLabel>
          <FocusTitle>
            {review.length === 0 ? (
              "都審完了"
            ) : (
              <>
                <FocusHighlight>
                  <NumberTicker value={review.length} />
                </FocusHighlight>{" "}
                筆審核中
                {review.every((expense) => expense.amountTwd !== null) &&
                  `，共 NT$${twdSum(review).toLocaleString("en-US")}`}
              </>
            )}
          </FocusTitle>
        </Focus>
        <Tabs defaultValue="expenses" className="flex flex-col gap-6">
          <TabsList>
            <TabsTrigger value="expenses">支出</TabsTrigger>
            <TabsTrigger value="claims">請款</TabsTrigger>
          </TabsList>
          <TabsContent value="expenses">
            <Suspense>
              <ExpenseList
                expenses={expenses}
                projects={projects}
                fileDetails={fileDetails}
              />
            </Suspense>
          </TabsContent>
          <TabsContent value="claims">
            <ClaimList claims={claims} />
          </TabsContent>
        </Tabs>
      </div>
    </PortalShell>
  )
}
