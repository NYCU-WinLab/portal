import {
  Focus,
  FocusHighlight,
  FocusLabel,
  FocusTitle,
  FocusMeta,
} from "@/components/focus"
import { AddressTabs } from "@/components/address-tabs"
import { pickTab } from "@/lib/pick-tab"
import { FieldList, FieldRow } from "@/components/field-list"
import { EmptyState } from "@/components/empty-state"
import { PageHeader, SectionHeader } from "@/components/page-header"
import { PortalShell } from "@/components/portal-shell"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { getMemberAvatar } from "@/lib/actions/avatars"
import { errorMessage, runAction } from "@/lib/actions/define"
import { getBentoStats } from "@/lib/actions/bento"
import { getMyDoorGreeting } from "@/lib/actions/door-greetings"
import { getProfile } from "@/lib/actions/profile"
import { listMemberAliases } from "@/lib/actions/member-aliases"
import { getReimburseStats } from "@/lib/actions/reimburse"
import { getMySignature, getMySignatureImage } from "@/lib/actions/signature"
import { getTripStats } from "@/lib/actions/trip"
import { listLabMeetingStats } from "@/lib/actions/stats"
import { requireActor } from "@/lib/auth/session"
import { ntd } from "@/lib/money"
import { accountConsoleUrl } from "@/lib/keycloak"

import { AliasGroup, AvatarRow } from "./account-settings"
import { DoorGreetingSettings } from "./door-greeting-settings"
import { SignatureSettings } from "./signature-settings"
import { SignOutButton } from "./sign-out-button"

export const dynamic = "force-dynamic"

const fields = [
  ["chineseName", "中文姓名"],
  ["lastName", "英文姓"],
  ["firstName", "英文名"],
  ["username", "帳號"],
  ["email", "信箱"],
  ["studentId", "學號"],
] as const

// A Keycloak group as members say it: /lab-member/114 is the cohort and
// /lab-member/master the status. Groups that only grant access to a system
// are not shown.
const statusLabel: Record<string, string> = {
  teacher: "老師",
  assistant: "助理",
  doctoral: "博士",
  master: "碩士",
  undergrad: "大學部",
  alumni: "已畢業",
}
function groupLabel(group: string) {
  const [root, leaf] = group.split("/").filter(Boolean)
  if (root !== "lab-member" || !leaf) return null
  return /^\d+$/.test(leaf) ? `${leaf} 級` : (statusLabel[leaf] ?? null)
}

const tabs = [
  { value: "account" },
  { value: "signature" },
  { value: "door" },
  { value: "records" },
]

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const { tab } = await searchParams
  const initial = pickTab(tabs, tab)
  const actor = await requireActor(tab ? `/profile?tab=${initial}` : "/profile")
  const [
    profile,
    stats,
    bento,
    ledger,
    signature,
    image,
    trips,
    door,
    avatar,
    aliases,
  ] = await Promise.all([
    runAction(getProfile, actor, {}).catch((error: unknown) => ({
      error: errorMessage(error),
    })),
    runAction(listLabMeetingStats, actor, {}),
    runAction(getBentoStats, actor, {}),
    runAction(getReimburseStats, actor, {}),
    runAction(getMySignature, actor, {}),
    runAction(getMySignatureImage, actor, {}),
    runAction(getTripStats, actor, {}),
    runAction(getMyDoorGreeting, actor, {}),
    runAction(getMemberAvatar, actor, { user_id: actor.userId }),
    runAction(listMemberAliases, actor, {}),
  ])
  const travel = trips.members.find((row) => row.userId === actor.userId)
  const paid = ledger.applicants.find((row) => row.applicantId === actor.userId)
  const lunch = bento.members.find((row) => row.userId === actor.userId)
  const mine = stats.members.find((row) => row.userId === actor.userId)
  const count = (done: number, next: number) =>
    `${done} 次${next ? `，之後排了 ${next} 次` : ""}`

  return (
    <PortalShell
      page={{ label: "Profile", href: "/profile", tip: "Keycloak 帳號" }}
    >
      <div className="flex flex-col gap-12">
        <PageHeader
          title="我的資料"
          actions={
            <>
              <a
                href={accountConsoleUrl()}
                className={buttonVariants({ variant: "outline" })}
              >
                修改
              </a>
              <SignOutButton />
            </>
          }
        />
        <Focus>
          <FocusLabel>你</FocusLabel>
          <FocusTitle>
            <FocusHighlight>
              {("error" in profile ? null : profile.chineseName) ?? "你"}
            </FocusHighlight>
          </FocusTitle>
          {mine && (
            <FocusMeta>
              <span>
                報告 {mine.presented} 次，提問 {mine.asked} 次
              </span>
            </FocusMeta>
          )}
        </Focus>
        <AddressTabs
          initial={initial}
          tabs={[
            {
              value: "account",
              label: "帳號",
              content: (
                <div className="flex flex-col gap-8">
                  {"error" in profile ? (
                    <p className="text-muted-foreground">{profile.error}</p>
                  ) : (
                    <FieldList>
                      {fields.map(([key, label]) => (
                        <FieldRow key={key} label={label}>
                          {profile[key] || (
                            <span className="text-muted-foreground">未填</span>
                          )}
                        </FieldRow>
                      ))}
                      <FieldRow label="分組">
                        {profile.groups.some(groupLabel) ? (
                          <div className="flex flex-wrap gap-2">
                            {profile.groups.map(groupLabel).map(
                              (group) =>
                                group && (
                                  <Badge key={group} variant="outline">
                                    {group}
                                  </Badge>
                                )
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">
                            沒有分組
                          </span>
                        )}
                      </FieldRow>
                    </FieldList>
                  )}
                  <AvatarRow
                    name={"error" in profile ? "" : (profile.chineseName ?? "")}
                    src={
                      avatar &&
                      `/avatars/${actor.userId}?size=large&v=${avatar.version}`
                    }
                  />
                  <AliasGroup aliases={aliases.aliases} />
                </div>
              ),
            },
            {
              value: "signature",
              label: "簽名",
              content: (
                <SignatureSettings
                  image={image.dataUrl}
                  stamp={signature.stamp}
                  corner={signature.corner}
                />
              ),
            },
            {
              value: "door",
              label: "門口",
              content: (
                <DoorGreetingSettings
                  suffix={door.suffix}
                  speakName={door.speak_name}
                  playlist={door.playlist}
                />
              ),
            },
            {
              value: "records",
              label: "紀錄",
              content: (
                <div className="flex flex-col gap-12">
                  {mine && (
                    <section className="flex flex-col gap-6">
                      <SectionHeader title="實驗室會議" />
                      <FieldList>
                        <FieldRow label="報告">
                          {count(mine.presented, mine.presentScheduled)}
                        </FieldRow>
                        <FieldRow label="提問">
                          {count(mine.asked, mine.askScheduled)}
                        </FieldRow>
                        <FieldRow label="請假">
                          {count(mine.leaves, mine.leaveScheduled)}
                        </FieldRow>
                      </FieldList>
                    </section>
                  )}
                  {lunch && (
                    <section className="flex flex-col gap-6">
                      <SectionHeader title="便當" />
                      <FieldList>
                        <FieldRow label="點過">
                          {lunch.dishes} 份，{lunch.kinds} 種
                        </FieldRow>
                        <FieldRow label="花了">{ntd(lunch.spent)}</FieldRow>
                        {lunch.favorite && (
                          <FieldRow label="最常點">
                            {lunch.favorite.name} × {lunch.favorite.count}
                          </FieldRow>
                        )}
                      </FieldList>
                    </section>
                  )}
                  {paid && (
                    <section className="flex flex-col gap-6">
                      <SectionHeader title="記帳" />
                      <FieldList>
                        <FieldRow label="報帳">
                          {paid.entries} 筆，{ntd(paid.total)}
                        </FieldRow>
                        {paid.owed > 0 && (
                          <FieldRow label="未轉帳">{ntd(paid.owed)}</FieldRow>
                        )}
                      </FieldList>
                    </section>
                  )}
                  {travel && (
                    <section className="flex flex-col gap-6">
                      <SectionHeader title="出差" />
                      <FieldList>
                        <FieldRow label="上傳">
                          {travel.trips} 趟，{travel.files} 份
                        </FieldRow>
                      </FieldList>
                    </section>
                  )}
                  {!mine && !lunch && !paid && !travel && (
                    <EmptyState noun="紀錄" />
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>
    </PortalShell>
  )
}
