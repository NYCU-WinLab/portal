import { labStatuses, labStatusOf, type LabStatus } from "@/lib/keycloak"

export const MEMBER_STATUS_LABELS: Record<LabStatus, string> = {
  teacher: "老師",
  assistant: "助理",
  doctoral: "博士",
  master: "碩士",
  undergrad: "大學部",
  alumni: "已畢業",
}

/** Statuses an accounts admin (non-portal) may move members between. */
export const ACCOUNTS_ADMIN_STATUSES: readonly LabStatus[] = [
  "undergrad",
  "master",
  "doctoral",
  "alumni",
]

export const OFFBOARDING_ITEM_KINDS = [
  "mail_group_remove",
  "mail_group_add",
  "door_card",
  "presenter",
  "ssh_grant",
  "admin_role",
  "group_manager",
  "application_notifiee",
  "project_group",
] as const

export type OffboardingItemKind = (typeof OFFBOARDING_ITEM_KINDS)[number]

export type OffboardingItemStatus = "pending" | "done" | "kept" | "failed"

export const OFFBOARDING_KIND_META: Record<
  OffboardingItemKind,
  { label: string; href: string }
> = {
  mail_group_remove: { label: "移出群組信", href: "/groups" },
  mail_group_add: { label: "加入校友群組信", href: "/groups" },
  door_card: { label: "門禁卡", href: "/door/cards" },
  presenter: { label: "會議報告名單", href: "/meetings/presenters" },
  ssh_grant: { label: "SSH 服務授權", href: "/keys" },
  admin_role: { label: "Portal 管理員", href: "/admins" },
  group_manager: { label: "群組信管理者", href: "/groups" },
  application_notifiee: {
    label: "帳號申請通知人",
    href: "/applications/settings",
  },
  project_group: { label: "Keycloak 專案群組", href: "/members/offboarding" },
}

export const OFFBOARDING_STATUS_LABELS: Record<OffboardingItemStatus, string> =
  {
    pending: "待處理",
    done: "已完成",
    kept: "保留",
    failed: "失敗",
  }

/**
 * Portal admins can change any member status. Accounts admins can only move
 * student/alumni members within undergrad, master, doctoral, and alumni.
 */
export function canManageMemberStatus(
  role: { isPortalAdmin: boolean; isAccountsAdmin: boolean },
  beforeStatus: LabStatus | null | undefined,
  afterStatus: LabStatus
): boolean {
  if (role.isPortalAdmin) return true
  if (!role.isAccountsAdmin) return false
  if (!ACCOUNTS_ADMIN_STATUSES.includes(afterStatus)) return false
  return !beforeStatus || ACCOUNTS_ADMIN_STATUSES.includes(beforeStatus)
}

export function assignableStatusesFor(role: {
  isPortalAdmin: boolean
  isAccountsAdmin: boolean
}): readonly LabStatus[] {
  if (role.isPortalAdmin) return labStatuses
  if (role.isAccountsAdmin) return ACCOUNTS_ADMIN_STATUSES
  return []
}

const LAB_STATUS_PATH = /^\/lab-member\/([a-z]+)$/
const LAB_COHORT_PATH = /^\/lab-member\/(\d{3})$/
const PROJECT_GROUP_PATH = /^\/winlab-projects\/([a-z0-9][a-z0-9-]{0,62})$/

/** Parses a member's Keycloak group paths into lab status, cohorts, and projects. */
export function extractLabGroups(paths: readonly string[]) {
  const statusPaths: string[] = []
  const statusNames: LabStatus[] = []
  const cohortPaths: string[] = []
  const cohorts: number[] = []
  const projectGroups: string[] = []

  for (const path of paths) {
    const statusMatch = LAB_STATUS_PATH.exec(path)
    if (statusMatch) {
      const matched = labStatuses.find((s) => s === statusMatch[1])
      if (matched) {
        statusPaths.push(path)
        statusNames.push(matched)
        continue
      }
    }
    const cohortMatch = LAB_COHORT_PATH.exec(path)
    if (cohortMatch) {
      cohortPaths.push(path)
      cohorts.push(Number(cohortMatch[1]))
      continue
    }
    const projectMatch = PROJECT_GROUP_PATH.exec(path)
    if (projectMatch) {
      projectGroups.push(projectMatch[1])
    }
  }

  return {
    statusPaths: [...new Set(statusPaths)],
    statusNames: [...new Set(statusNames)],
    cohortPaths: [...new Set(cohortPaths)],
    cohorts: [...new Set(cohorts)].sort((a, b) => b - a),
    currentStatus: labStatusOf(statusNames) ?? null,
    currentCohort: cohorts.length > 0 ? Math.max(...cohorts) : null,
    projectGroups: [...new Set(projectGroups)].sort(),
  }
}

export type LabGroupTransitionPlan = {
  joins: string[]
  leaves: string[]
  beforeStatus: LabStatus | null
  afterStatus: LabStatus
  beforeCohort: number | null
  afterCohort: number | null
  changed: boolean
}

/**
 * Computes the Keycloak group joins and leaves for a status/cohort update.
 * targetCohort:
 *   - undefined: keep existing cohort groups untouched (e.g. graduation -> alumni)
 *   - number: join /lab-member/<number> and leave any other 3-digit cohort groups
 *   - null: leave all 3-digit cohort groups
 */
export function planLabGroupTransition(input: {
  currentPaths: readonly string[]
  targetStatus: LabStatus
  targetCohort?: number | null
}): LabGroupTransitionPlan {
  const parsed = extractLabGroups(input.currentPaths)
  const joins: string[] = []
  const leaves: string[] = []

  const targetStatusPath = `/lab-member/${input.targetStatus}`
  if (!parsed.statusPaths.includes(targetStatusPath)) {
    joins.push(targetStatusPath)
  }
  for (const path of parsed.statusPaths) {
    if (path !== targetStatusPath) leaves.push(path)
  }

  let afterCohort = parsed.currentCohort
  if (input.targetCohort !== undefined) {
    if (input.targetCohort === null) {
      afterCohort = null
      for (const path of parsed.cohortPaths) leaves.push(path)
    } else {
      const targetCohortPath = `/lab-member/${input.targetCohort}`
      afterCohort = input.targetCohort
      if (!parsed.cohortPaths.includes(targetCohortPath)) {
        joins.push(targetCohortPath)
      }
      for (const path of parsed.cohortPaths) {
        if (path !== targetCohortPath) leaves.push(path)
      }
    }
  }

  return {
    joins,
    leaves,
    beforeStatus: parsed.currentStatus,
    afterStatus: input.targetStatus,
    beforeCohort: parsed.currentCohort,
    afterCohort,
    changed: joins.length > 0 || leaves.length > 0,
  }
}

/** True when every offboarding item has been resolved as done or kept. */
export function isOffboardingComplete(statuses: readonly string[]): boolean {
  return statuses.every((s) => s === "done" || s === "kept")
}
