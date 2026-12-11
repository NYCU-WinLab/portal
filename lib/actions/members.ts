import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { memberExtras } from "@/lib/actions/member-aliases"
import {
  type LabStatus,
  labDirectory,
  labStatuses,
  realmAccounts,
} from "@/lib/keycloak"
import { taipeiToday } from "@/lib/leave-dates"
import { gradeLabel } from "@/lib/semester"

export type MemberStatus = LabStatus

export const listLabMembers = defineAction({
  name: "list_lab_members",
  title: "成員通訊錄",
  description:
    "The lab's member directory from Keycloak: every enabled account in a /lab-member status group, current members and alumni, except those Keycloak marks as not people (the /system group). Each has id (Keycloak id), name (Chinese), name_en, username, email, phone, student_id, status (teacher, assistant, doctoral, master, undergrad or alumni), cohort (ROC admission year, from the /lab-member/<year> group) title (博三 or 碩二 for a graduate student in a cohort group, 專題生 for current undergraduates, else the position Keycloak holds, or null; a graduate student with no cohort group has cohort null and falls back to the position), user_id (portal user id, null for someone who never signed in to the portal), aliases (nicknames, see resolve_member) and wiki (their wiki person page path, or null). Sorted by status, then cohort, then name.",
  kind: "query",
  input: z.object({}),
  run: async () => {
    const [accounts, directory, extras] = await Promise.all([
      realmAccounts(),
      labDirectory(),
      memberExtras(),
    ])
    const today = taipeiToday()
    const order = new Map(labStatuses.map((status, i) => [status, i]))
    return accounts
      .flatMap((account) => {
        const grouped = directory.get(account.id)
        if (!grouped?.status) return []
        const { status, cohort = null } = grouped
        const attrs = account.attributes
        const extra = extras.get(account.id)
        return {
          id: account.id,
          name: attrs.chinese_name ?? account.username,
          name_en: [account.firstName, account.lastName]
            .filter(Boolean)
            .join(" "),
          username: account.username,
          email: account.email ?? null,
          phone: attrs.phone ?? null,
          student_id: attrs.student_id ?? null,
          status,
          cohort,
          title:
            gradeLabel(status, cohort, today) ??
            (status === "undergrad" ? "專題生" : null) ??
            attrs.position ??
            null,
          user_id: extra?.user_id ?? null,
          aliases: extra?.aliases ?? [],
          wiki: extra?.wiki ?? null,
        }
      })
      .sort(
        (a, b) =>
          order.get(a.status)! - order.get(b.status)! ||
          (b.cohort ?? 0) - (a.cohort ?? 0) ||
          a.name.localeCompare(b.name, "zh-TW")
      )
  },
})
