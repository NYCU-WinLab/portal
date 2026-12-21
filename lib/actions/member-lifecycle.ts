import { randomUUID } from "node:crypto"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"

import { revokeAdmin } from "@/lib/actions/admins"
import { setApplicationNotifiee } from "@/lib/actions/applications"
import { adminAppsOf, isAdmin, requireAdmin } from "@/lib/actions/authz"
import {
  type Actor,
  defineAction,
  errorMessage,
  Refusal,
  runAction,
} from "@/lib/actions/define"
import { deleteDoorCard } from "@/lib/actions/door-cards"
import {
  addMailGroupMembers,
  removeMailGroupMember,
  setMailGroupManager,
} from "@/lib/actions/groups"
import { revokeSshServiceGrant } from "@/lib/actions/keys"
import { addPresenter, removePresenter } from "@/lib/actions/presenters"
import { adminApps, type AdminApp } from "@/lib/apps"
import { db } from "@/lib/db"
import {
  account,
  admins,
  applicationNotifiees,
  doorCards,
  groupManagers,
  memberOffboardingItems,
  memberOffboardingMailRules,
  memberOffboardings,
  memberStatusChanges,
  presenters,
  sshServiceGrants,
  sshServices,
  user,
} from "@/lib/db/schema"
import { visibleGroups } from "@/lib/groups/authorize"
import { getGroup, listDomainGroups, listGroupsOf } from "@/lib/groups/google"
import { groupsApiFromEnv } from "@/lib/groups/google-auth"
import { parseGroupId } from "@/lib/groups/membership"
import { isManageableGroup } from "@/lib/groups/scope"
import {
  adminClientConfigured,
  findKeycloakUser,
  forgetDirectoryCaches,
  getKeycloakUserGroupPaths,
  keycloakReader,
  labCohortYears,
  labStatuses,
  type LabStatus,
} from "@/lib/keycloak"
import {
  assignableStatusesFor,
  canManageMemberStatus,
  extractLabGroups,
  isOffboardingComplete,
  MEMBER_STATUS_LABELS,
  type OffboardingItemKind,
  type OffboardingItemStatus,
  planLabGroupTransition,
} from "@/lib/member-lifecycle"

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export type OffboardingCandidate = {
  kind: OffboardingItemKind
  targetKey: string
  label: string
  detail: Record<string, unknown>
  defaultChecked: boolean
  canExecute: boolean
  blockedReason: string | null
}

function keycloakDisplayName(u: {
  username: string
  firstName?: string
  lastName?: string
  attributes?: Record<string, string[]>
}) {
  return (
    u.attributes?.chinese_name?.[0]?.trim() ||
    [u.firstName, u.lastName].filter(Boolean).join(" ") ||
    u.username
  )
}

async function actorKeycloakSub(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ sub: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "keycloak")))
    .limit(1)
  return row?.sub ?? null
}

async function targetPortalUserId(keycloakId: string): Promise<string | null> {
  const [row] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(
      and(eq(account.accountId, keycloakId), eq(account.providerId, "keycloak"))
    )
    .limit(1)
  return row?.userId ?? null
}

async function actorManagedGroupIds(userId: string): Promise<Set<string>> {
  const rows = await db
    .select({ groupId: groupManagers.groupId })
    .from(groupManagers)
    .where(eq(groupManagers.userId, userId))
  return new Set(rows.map((r) => r.groupId))
}

function canExecuteKind(
  kind: OffboardingItemKind,
  detail: Record<string, unknown> | null,
  apps: ReadonlySet<AdminApp>,
  managedGroups: ReadonlySet<string>
): boolean {
  switch (kind) {
    case "mail_group_remove":
    case "mail_group_add": {
      const groupId = typeof detail?.groupId === "string" ? detail.groupId : ""
      return apps.has("portal") || managedGroups.has(groupId)
    }
    case "door_card":
      return apps.has("door")
    case "presenter":
      return apps.has("meetings")
    case "ssh_grant":
    case "group_manager":
      return apps.has("portal")
    case "admin_role":
      return apps.has("portal") && detail?.isLastPortalAdmin !== true
    case "application_notifiee":
      return apps.has("accounts")
    case "project_group":
      return apps.has("accounts") || apps.has("portal")
  }
}

function canResolveKind(
  kind: OffboardingItemKind,
  detail: Record<string, unknown> | null,
  apps: ReadonlySet<AdminApp>,
  managedGroups: ReadonlySet<string>
): boolean {
  if (apps.has("portal") || apps.has("accounts")) return true
  return canExecuteKind(kind, detail, apps, managedGroups)
}

async function collectOffboardingCandidates(
  actor: Actor,
  target: {
    keycloakId: string
    userId: string | null
    email: string | null
    projectGroups: string[]
  }
): Promise<OffboardingCandidate[]> {
  const [apps, managedGroups, mailRules] = await Promise.all([
    adminAppsOf(actor),
    actorManagedGroupIds(actor.userId),
    db.select().from(memberOffboardingMailRules),
  ])
  const items: OffboardingCandidate[] = []

  // 1. Google Groups (direct memberships + default rules).
  const api = groupsApiFromEnv()
  if (api && target.email) {
    const removeRuleIds = new Set(
      mailRules.filter((r) => r.action === "remove").map((r) => r.groupId)
    )
    const addRuleIds = mailRules
      .filter((r) => r.action === "add")
      .map((r) => r.groupId)

    const [directGroups, domainGroups] = await Promise.all([
      listGroupsOf(api, target.email).catch(() => []),
      addRuleIds.length > 0
        ? listDomainGroups(api).catch(() => [])
        : Promise.resolve([]),
    ])

    const directIds = new Set(directGroups.map((g) => g.id))
    for (const group of directGroups) {
      if (!isManageableGroup(group.email, api.domain)) continue
      const canExec = apps.has("portal") || managedGroups.has(group.id)
      items.push({
        kind: "mail_group_remove",
        targetKey: group.id,
        label: `${group.name} (${group.email})`,
        detail: {
          groupId: group.id,
          groupEmail: group.email,
          groupName: group.name,
          email: target.email,
        },
        defaultChecked: removeRuleIds.has(group.id),
        canExecute: canExec,
        blockedReason: canExec ? null : "需要 Portal 或該群組管理者權限",
      })
    }

    const byId = new Map(domainGroups.map((g) => [g.id, g]))
    for (const groupId of addRuleIds) {
      if (directIds.has(groupId)) continue
      const group = byId.get(groupId)
      if (!group || !isManageableGroup(group.email, api.domain)) continue
      const canExec = apps.has("portal") || managedGroups.has(group.id)
      items.push({
        kind: "mail_group_add",
        targetKey: group.id,
        label: `${group.name} (${group.email})`,
        detail: {
          groupId: group.id,
          groupEmail: group.email,
          groupName: group.name,
          email: target.email,
        },
        defaultChecked: true,
        canExecute: canExec,
        blockedReason: canExec ? null : "需要 Portal 或該群組管理者權限",
      })
    }
  }

  // 2. Portal DB resources (only when the member has signed in to Portal).
  if (target.userId) {
    const [cards, presenterRow, grants, adminRows, managerRows, notifieeRow] =
      await Promise.all([
        db
          .select({ cardId: doorCards.cardId, note: doorCards.note })
          .from(doorCards)
          .where(eq(doorCards.holderId, target.userId)),
        db
          .select({ userId: presenters.userId })
          .from(presenters)
          .where(eq(presenters.userId, target.userId))
          .limit(1),
        db
          .select({
            serviceId: sshServices.id,
            slug: sshServices.slug,
            name: sshServices.name,
          })
          .from(sshServiceGrants)
          .innerJoin(
            sshServices,
            eq(sshServices.id, sshServiceGrants.serviceId)
          )
          .where(eq(sshServiceGrants.userId, target.userId)),
        db
          .select({ app: admins.app })
          .from(admins)
          .where(eq(admins.userId, target.userId)),
        db
          .select({ groupId: groupManagers.groupId })
          .from(groupManagers)
          .where(eq(groupManagers.userId, target.userId)),
        db
          .select({ userId: applicationNotifiees.userId })
          .from(applicationNotifiees)
          .where(eq(applicationNotifiees.userId, target.userId))
          .limit(1),
      ])

    for (const card of cards) {
      const canExec = apps.has("door")
      items.push({
        kind: "door_card",
        targetKey: card.cardId,
        label: card.note
          ? `門禁卡 ${card.cardId} (${card.note})`
          : `門禁卡 ${card.cardId}`,
        detail: { cardId: card.cardId, note: card.note },
        defaultChecked: false,
        canExecute: canExec,
        blockedReason: canExec ? null : "需要 Door 管理員權限",
      })
    }

    if (presenterRow.length > 0) {
      const canExec = apps.has("meetings")
      items.push({
        kind: "presenter",
        targetKey: target.userId,
        label: "移出會議報告順序",
        detail: { userId: target.userId },
        defaultChecked: true,
        canExecute: canExec,
        blockedReason: canExec ? null : "需要 Meetings 管理員權限",
      })
    }

    for (const grant of grants) {
      const canExec = apps.has("portal")
      items.push({
        kind: "ssh_grant",
        targetKey: grant.serviceId,
        label: `${grant.name} (${grant.slug})`,
        detail: {
          serviceId: grant.serviceId,
          slug: grant.slug,
          userId: target.userId,
        },
        defaultChecked: true,
        canExecute: canExec,
        blockedReason: canExec ? null : "需要 Portal 管理員權限",
      })
    }

    let portalAdminCount = 0
    if (adminRows.some((r) => r.app === "portal")) {
      const rows = await db
        .select({ userId: admins.userId })
        .from(admins)
        .where(eq(admins.app, "portal"))
      portalAdminCount = rows.length
    }

    for (const row of adminRows) {
      const appKey = row.app as AdminApp
      const isLastPortalAdmin = appKey === "portal" && portalAdminCount <= 1
      const canExec = apps.has("portal") && !isLastPortalAdmin
      items.push({
        kind: "admin_role",
        targetKey: appKey,
        label: `${adminApps[appKey] ?? appKey} 管理員`,
        detail: {
          userId: target.userId,
          app: appKey,
          isLastPortalAdmin,
        },
        defaultChecked: !isLastPortalAdmin,
        canExecute: canExec,
        blockedReason: isLastPortalAdmin
          ? "最後一位 Portal 管理員，請先交接再卸任"
          : apps.has("portal")
            ? null
            : "需要 Portal 管理員權限",
      })
    }

    if (managerRows.length > 0) {
      let groupNames = new Map<string, string>()
      if (api) {
        const all = await listDomainGroups(api).catch(() => [])
        groupNames = new Map(all.map((g) => [g.id, `${g.name} (${g.email})`]))
      }
      for (const row of managerRows) {
        const canExec = apps.has("portal")
        items.push({
          kind: "group_manager",
          targetKey: row.groupId,
          label: groupNames.get(row.groupId) ?? row.groupId,
          detail: { groupId: row.groupId, userId: target.userId },
          defaultChecked: true,
          canExecute: canExec,
          blockedReason: canExec ? null : "需要 Portal 管理員權限",
        })
      }
    }

    if (notifieeRow.length > 0) {
      const canExec = apps.has("accounts")
      items.push({
        kind: "application_notifiee",
        targetKey: target.userId,
        label: "帳號申請 LINE 通知對象",
        detail: { userId: target.userId },
        defaultChecked: true,
        canExecute: canExec,
        blockedReason: canExec ? null : "需要 Accounts 管理員權限",
      })
    }
  }

  // 3. Keycloak /winlab-projects/* manual check items.
  for (const project of target.projectGroups) {
    items.push({
      kind: "project_group",
      targetKey: project,
      label: `/winlab-projects/${project}（Carrel 憑證已自動停發，請確認 GitLab / Teams 等外部權限）`,
      detail: { project },
      defaultChecked: false,
      canExecute: true,
      blockedReason: null,
    })
  }

  return items
}

async function syncOffboardingCompletion(tx: Tx, offboardingId: string) {
  const rows = await tx
    .select({ status: memberOffboardingItems.status })
    .from(memberOffboardingItems)
    .where(eq(memberOffboardingItems.offboardingId, offboardingId))
  const complete =
    rows.length > 0 && isOffboardingComplete(rows.map((r) => r.status))
  await tx
    .update(memberOffboardings)
    .set({ completedAt: complete ? new Date() : null })
    .where(eq(memberOffboardings.id, offboardingId))
}

async function runItemAction(
  actor: Actor,
  item: {
    id: string
    offboardingId: string
    kind: OffboardingItemKind
    targetKey: string
    detail: Record<string, unknown> | null
  }
): Promise<{ status: "done" | "failed"; error: string | null }> {
  const detail = item.detail ?? {}
  try {
    switch (item.kind) {
      case "mail_group_remove": {
        const groupId = String(detail.groupId ?? item.targetKey)
        const email = String(detail.email ?? "")
        if (!email) throw new Refusal("沒有成員信箱")
        const res = await runAction(removeMailGroupMember, actor, {
          groupId,
          email,
        })
        if (res.status === "unconfigured")
          throw new Refusal("Google 群組整合尚未設定")
        if (res.status === "forbidden")
          throw new Refusal(res.detail || "沒有權限移出這個群組信")
        if (res.status === "error")
          throw new Error(res.detail || "移出群組信失敗")
        if (res.data.outcome === "denied")
          throw new Refusal("沒有權限移出這個群組信")
        if (res.data.outcome === "protected")
          throw new Refusal("此成員是群組擁有者或管理者，未自動移出")
        if (res.data.outcome === "error")
          throw new Error(res.data.detail ?? "移出群組信失敗")
        break
      }
      case "mail_group_add": {
        const groupId = String(detail.groupId ?? item.targetKey)
        const email = String(detail.email ?? "")
        if (!email) throw new Refusal("沒有成員信箱")
        const res = await runAction(addMailGroupMembers, actor, {
          groupId,
          emails: [email],
        })
        if (res.status === "unconfigured")
          throw new Refusal("Google 群組整合尚未設定")
        if (res.status === "forbidden")
          throw new Refusal(res.detail || "沒有權限加入這個群組信")
        if (res.status === "error")
          throw new Error(res.detail || "加入群組信失敗")
        const first = res.data[0]
        if (first && first.outcome === "denied")
          throw new Refusal("沒有權限加入這個群組信")
        if (first && first.outcome === "error")
          throw new Error(first.detail ?? "加入群組信失敗")
        break
      }
      case "door_card": {
        const cardId = String(detail.cardId ?? item.targetKey)
        await runAction(deleteDoorCard, actor, { cardId })
        break
      }
      case "presenter": {
        const userId = String(detail.userId ?? item.targetKey)
        try {
          await runAction(removePresenter, actor, { userId })
        } catch (err) {
          if (err instanceof Refusal && err.message === "不在報告順序裡") break
          throw err
        }
        break
      }
      case "ssh_grant": {
        const serviceId = String(detail.serviceId ?? item.targetKey)
        const userId = String(detail.userId ?? "")
        try {
          await runAction(revokeSshServiceGrant, actor, {
            id: serviceId,
            user_id: userId,
          })
        } catch (err) {
          if (err instanceof Refusal && err.message === "這個成員沒有這個服務")
            break
          throw err
        }
        break
      }
      case "admin_role": {
        const userId = String(detail.userId ?? "")
        const app = String(detail.app ?? item.targetKey) as AdminApp
        try {
          await runAction(revokeAdmin, actor, { userId, app })
        } catch (err) {
          if (err instanceof Refusal && err.message.startsWith("他不是 ")) break
          throw err
        }
        break
      }
      case "group_manager": {
        const groupId = String(detail.groupId ?? item.targetKey)
        const userId = String(detail.userId ?? "")
        await runAction(setMailGroupManager, actor, {
          groupId,
          userId,
          manager: false,
        })
        break
      }
      case "application_notifiee": {
        const userId = String(detail.userId ?? item.targetKey)
        await runAction(setApplicationNotifiee, actor, {
          userId,
          notify: false,
        })
        break
      }
      case "project_group": {
        await requireAdmin(actor, ["accounts", "portal"])
        break
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(memberOffboardingItems)
        .set({
          status: "done",
          handledBy: actor.userId,
          handledAt: new Date(),
          error: null,
        })
        .where(eq(memberOffboardingItems.id, item.id))
      await syncOffboardingCompletion(tx, item.offboardingId)
    })
    return { status: "done", error: null }
  } catch (error) {
    const msg = errorMessage(error)
    await db
      .update(memberOffboardingItems)
      .set({
        status: "failed",
        handledBy: actor.userId,
        handledAt: new Date(),
        error: msg,
      })
      .where(eq(memberOffboardingItems.id, item.id))
    return { status: "failed", error: msg }
  }
}

async function executeMemberTransition(
  actor: Actor,
  role: { isPortalAdmin: boolean; isAccountsAdmin: boolean },
  actorSub: string | null,
  input: {
    keycloakId: string
    status: LabStatus
    cohort?: number | null
    note?: string
    batchId?: string | null
    createOffboarding: boolean
    addToPresenters?: boolean
    executeItems?: { kind: string; targetKey: string }[]
    skipCohortCheck?: boolean
  }
) {
  if (actorSub && input.keycloakId === actorSub) {
    throw new Refusal("不能修改自己的成員狀態")
  }

  const [kcUser, paths] = await Promise.all([
    findKeycloakUser(input.keycloakId),
    getKeycloakUserGroupPaths(input.keycloakId),
  ])
  if (!kcUser || kcUser.enabled === false) {
    throw new Refusal("找不到這個 Keycloak 帳號或帳號已停用")
  }
  if (paths.some((p) => p === "/system" || p.startsWith("/system/"))) {
    throw new Refusal("不能修改 /system 系統帳號的狀態")
  }

  const parsed = extractLabGroups(paths)
  if (!canManageMemberStatus(role, parsed.currentStatus, input.status)) {
    throw new Refusal("只有 Portal 管理員可以變更老師或助理的狀態")
  }

  if (!input.skipCohortCheck && typeof input.cohort === "number") {
    const exists = await keycloakReader().groupExists(
      `/lab-member/${input.cohort}`
    )
    if (!exists) {
      throw new Refusal(
        `學年度群組 /lab-member/${input.cohort} 不存在，請先在 Keycloak 建立`
      )
    }
  }

  const targetUserId = await targetPortalUserId(input.keycloakId)
  const targetName = keycloakDisplayName(kcUser)
  const plan = planLabGroupTransition({
    currentPaths: paths,
    targetStatus: input.status,
    targetCohort: input.cohort,
  })

  const manager = keycloakReader()
  let appliedAny = false
  try {
    for (const path of plan.joins) {
      const res = await manager.joinGroup(input.keycloakId, path)
      if (res === "user_gone") throw new Refusal("Keycloak 找不到這個帳號")
      if (res === "group_missing")
        throw new Refusal(`Keycloak 群組 ${path} 不存在`)
      if (res === "group_forbidden")
        throw new Refusal(
          `Keycloak client 沒有 ${path} 的管理權限，請檢查 Keycloak FGAP 設定`
        )
      if (res === "forbidden")
        throw new Refusal("Keycloak client 無權管理這個帳號")
      appliedAny = true
    }
    for (const path of plan.leaves) {
      const res = await manager.leaveGroup(input.keycloakId, path)
      if (res === "forbidden")
        throw new Refusal(`Keycloak client 無法將成員移出 ${path}`)
      appliedAny = true
    }
  } catch (err) {
    const msg = errorMessage(err)
    await db.insert(memberStatusChanges).values({
      actorId: actor.userId,
      via: actor.via,
      targetKeycloakId: input.keycloakId,
      targetUserId,
      targetName,
      targetUsername: kcUser.username,
      beforeStatus: plan.beforeStatus,
      afterStatus: plan.afterStatus,
      beforeCohort: plan.beforeCohort,
      afterCohort: plan.afterCohort,
      note: input.note || null,
      batchId: input.batchId ?? null,
      outcome: appliedAny ? "partial" : "failed",
      error: msg,
    })
    if (appliedAny) forgetDirectoryCaches()
    throw err
  }

  const [change] = await db
    .insert(memberStatusChanges)
    .values({
      actorId: actor.userId,
      via: actor.via,
      targetKeycloakId: input.keycloakId,
      targetUserId,
      targetName,
      targetUsername: kcUser.username,
      beforeStatus: plan.beforeStatus,
      afterStatus: plan.afterStatus,
      beforeCohort: plan.beforeCohort,
      afterCohort: plan.afterCohort,
      note: input.note || null,
      batchId: input.batchId ?? null,
      outcome: "ok",
    })
    .returning({ id: memberStatusChanges.id })

  if (
    input.addToPresenters &&
    (input.status === "master" || input.status === "doctoral") &&
    targetUserId &&
    (await isAdmin(actor, "meetings"))
  ) {
    try {
      await runAction(addPresenter, actor, { userId: targetUserId })
    } catch (err) {
      if (!(err instanceof Refusal && err.message === "已經在報告順序裡")) {
        throw err
      }
    }
  }

  let offboardingId: string | null = null
  const executed: {
    kind: string
    targetKey: string
    status: string
    error: string | null
  }[] = []
  let pendingCount = 0

  if (input.status === "alumni" && input.createOffboarding) {
    const candidates = await collectOffboardingCandidates(actor, {
      keycloakId: input.keycloakId,
      userId: targetUserId,
      email: kcUser.email ?? null,
      projectGroups: parsed.projectGroups,
    })

    const offboarding = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: memberOffboardings.id })
        .from(memberOffboardings)
        .where(
          and(
            eq(memberOffboardings.targetKeycloakId, input.keycloakId),
            isNull(memberOffboardings.completedAt)
          )
        )
        .limit(1)

      const record = existing
        ? existing
        : (
            await tx
              .insert(memberOffboardings)
              .values({
                statusChangeId: change.id,
                targetKeycloakId: input.keycloakId,
                targetUserId,
                targetName,
                targetUsername: kcUser.username,
                targetEmail: kcUser.email ?? null,
                startedBy: actor.userId,
                note: input.note || null,
              })
              .returning({ id: memberOffboardings.id })
          )[0]

      if (candidates.length > 0) {
        await tx
          .insert(memberOffboardingItems)
          .values(
            candidates.map((c) => ({
              offboardingId: record.id,
              kind: c.kind,
              targetKey: c.targetKey,
              label: c.label,
              detail: c.detail,
              status: "pending",
            }))
          )
          .onConflictDoNothing()
      } else {
        await tx
          .update(memberOffboardings)
          .set({ completedAt: new Date() })
          .where(eq(memberOffboardings.id, record.id))
      }
      return record
    })

    offboardingId = offboarding.id

    const wanted = new Set(
      (input.executeItems ?? []).map((x) => `${x.kind}:${x.targetKey}`)
    )
    const savedItems = await db
      .select()
      .from(memberOffboardingItems)
      .where(eq(memberOffboardingItems.offboardingId, offboarding.id))

    for (const item of savedItems) {
      if (
        (item.status === "pending" || item.status === "failed") &&
        wanted.has(`${item.kind}:${item.targetKey}`)
      ) {
        const res = await runItemAction(actor, {
          id: item.id,
          offboardingId: item.offboardingId,
          kind: item.kind as OffboardingItemKind,
          targetKey: item.targetKey,
          detail: item.detail,
        })
        executed.push({
          kind: item.kind,
          targetKey: item.targetKey,
          status: res.status,
          error: res.error,
        })
      }
    }

    const afterItems = await db
      .select({ status: memberOffboardingItems.status })
      .from(memberOffboardingItems)
      .where(eq(memberOffboardingItems.offboardingId, offboarding.id))
    pendingCount = afterItems.filter(
      (r) => r.status === "pending" || r.status === "failed"
    ).length
  }

  return {
    changeId: change.id,
    targetName,
    beforeStatus: plan.beforeStatus,
    afterStatus: plan.afterStatus,
    beforeCohort: plan.beforeCohort,
    afterCohort: plan.afterCohort,
    offboardingId,
    executed,
    pendingCount,
  }
}

export const getMemberManagementMeta = defineAction({
  name: "get_member_management_meta",
  admin: ["accounts", "portal"],
  title: "成員管理設定資訊",
  description:
    "Returns whether Keycloak member management is configured, available 3-digit ROC cohort groups, statuses the caller may assign, and Google mailing-list offboarding rules.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [apps, cohorts, mailRules] = await Promise.all([
      adminAppsOf(actor),
      labCohortYears().catch(() => [] as number[]),
      db.select().from(memberOffboardingMailRules),
    ])
    const isPortalAdmin = apps.has("portal")
    const isAccountsAdmin = apps.has("accounts")
    const assignableStatuses = assignableStatusesFor({
      isPortalAdmin,
      isAccountsAdmin,
    })

    const api = groupsApiFromEnv()
    let manageableMailGroups: {
      id: string
      email: string
      name: string
      rule: "remove" | "add" | null
    }[] = []
    if (api) {
      const managed = await actorManagedGroupIds(actor.userId)
      const all = await listDomainGroups(api).catch(() => [])
      const ruleByGroup = new Map(
        mailRules.map((r) => [r.groupId, r.action as "remove" | "add"])
      )
      manageableMailGroups = visibleGroups(all, {
        isAdmin: isPortalAdmin,
        managed,
        domain: api.domain,
      })
        .sort((a, b) => a.email.localeCompare(b.email))
        .map((g) => ({
          id: g.id,
          email: g.email,
          name: g.name,
          rule: ruleByGroup.get(g.id) ?? null,
        }))
    }

    return {
      configured: adminClientConfigured(),
      cohorts,
      isPortalAdmin,
      isAccountsAdmin,
      assignableStatuses,
      googleGroupsConfigured: Boolean(api),
      mailRules: mailRules.map((r) => ({
        groupId: r.groupId,
        action: r.action as "remove" | "add",
      })),
      manageableMailGroups,
    }
  },
})

export const inspectMemberOffboarding = defineAction({
  name: "inspect_member_offboarding",
  admin: ["accounts", "portal"],
  title: "盤點成員離校項目",
  description:
    "Inspects a member's cross-app resources (Google mailing lists, door cards, presenter roster, SSH service grants, admin roles, group manager roles, application notifiee status, and Keycloak project groups) before or during offboarding.",
  kind: "query",
  input: z.object({ keycloakId: z.string().min(1) }),
  run: async (actor, { keycloakId }) => {
    const [kcUser, paths, targetUserId] = await Promise.all([
      findKeycloakUser(keycloakId),
      getKeycloakUserGroupPaths(keycloakId),
      targetPortalUserId(keycloakId),
    ])
    if (!kcUser || kcUser.enabled === false) {
      throw new Refusal("找不到這個 Keycloak 帳號或帳號已停用")
    }
    if (paths.some((p) => p === "/system" || p.startsWith("/system/"))) {
      throw new Refusal("不能操作 /system 系統帳號")
    }
    const parsed = extractLabGroups(paths)
    const [items, [openOffboarding]] = await Promise.all([
      collectOffboardingCandidates(actor, {
        keycloakId,
        userId: targetUserId,
        email: kcUser.email ?? null,
        projectGroups: parsed.projectGroups,
      }),
      db
        .select({ id: memberOffboardings.id })
        .from(memberOffboardings)
        .where(
          and(
            eq(memberOffboardings.targetKeycloakId, keycloakId),
            isNull(memberOffboardings.completedAt)
          )
        )
        .limit(1),
    ])

    return {
      keycloakId,
      name: keycloakDisplayName(kcUser),
      username: kcUser.username,
      email: kcUser.email ?? null,
      status: parsed.currentStatus,
      cohort: parsed.currentCohort,
      openOffboardingId: openOffboarding?.id ?? null,
      items,
    }
  },
})

export const updateMemberStatus = defineAction({
  name: "update_member_status",
  admin: ["accounts", "portal"],
  title: "變更成員狀態",
  description:
    "Updates one member's /lab-member/<status> and optional /lab-member/<cohort> group in Keycloak, clears directory caches, writes an audit row in member_status_changes, and opens an offboarding checklist when moving to alumni.",
  kind: "mutation",
  confirm: true,
  input: z.object({
    keycloakId: z.string().min(1),
    status: z.enum(labStatuses),
    cohort: z.number().int().min(100).max(999).nullable().optional(),
    note: z.string().trim().max(200).optional(),
    createOffboarding: z.boolean().default(true),
    addToPresenters: z.boolean().optional(),
    executeItems: z
      .array(z.object({ kind: z.string(), targetKey: z.string() }))
      .optional(),
  }),
  run: async (actor, input) => {
    if (!adminClientConfigured()) {
      throw new Refusal(
        "尚未設定 Keycloak 後端管理帳號（KEYCLOAK_ADMIN_CLIENT_ID / _SECRET）"
      )
    }
    const [apps, actorSub] = await Promise.all([
      adminAppsOf(actor),
      actorKeycloakSub(actor.userId),
    ])
    const result = await executeMemberTransition(
      actor,
      {
        isPortalAdmin: apps.has("portal"),
        isAccountsAdmin: apps.has("accounts"),
      },
      actorSub,
      input
    )
    forgetDirectoryCaches()
    return result
  },
})

export const batchUpdateMemberStatus = defineAction({
  name: "batch_update_member_status",
  admin: ["accounts", "portal"],
  title: "批次變更成員狀態",
  description:
    "Updates multiple members' /lab-member/<status> and optional cohort in Keycloak in one batch, recording each attempt under a shared batch_id and opening offboarding checklists when moving to alumni.",
  kind: "mutation",
  confirm: true,
  input: z.object({
    keycloakIds: z.array(z.string().min(1)).min(1).max(100),
    status: z.enum(labStatuses),
    cohort: z.number().int().min(100).max(999).nullable().optional(),
    note: z.string().trim().max(200).optional(),
    createOffboarding: z.boolean().default(true),
  }),
  run: async (actor, input) => {
    if (!adminClientConfigured()) {
      throw new Refusal(
        "尚未設定 Keycloak 後端管理帳號（KEYCLOAK_ADMIN_CLIENT_ID / _SECRET）"
      )
    }
    if (typeof input.cohort === "number") {
      const exists = await keycloakReader().groupExists(
        `/lab-member/${input.cohort}`
      )
      if (!exists) {
        throw new Refusal(
          `學年度群組 /lab-member/${input.cohort} 不存在，請先在 Keycloak 建立`
        )
      }
    }
    const [apps, actorSub] = await Promise.all([
      adminAppsOf(actor),
      actorKeycloakSub(actor.userId),
    ])
    const role = {
      isPortalAdmin: apps.has("portal"),
      isAccountsAdmin: apps.has("accounts"),
    }
    const batchId = randomUUID()
    const uniqueIds = [...new Set(input.keycloakIds)]
    const results: {
      keycloakId: string
      name: string | null
      ok: boolean
      error: string | null
      offboardingId: string | null
    }[] = []

    for (const keycloakId of uniqueIds) {
      try {
        const res = await executeMemberTransition(actor, role, actorSub, {
          keycloakId,
          status: input.status,
          cohort: input.cohort,
          note: input.note,
          batchId,
          createOffboarding: input.createOffboarding,
          skipCohortCheck: true,
        })
        results.push({
          keycloakId,
          name: res.targetName,
          ok: true,
          error: null,
          offboardingId: res.offboardingId,
        })
      } catch (err) {
        results.push({
          keycloakId,
          name: null,
          ok: false,
          error: errorMessage(err),
          offboardingId: null,
        })
      }
    }

    forgetDirectoryCaches()
    return {
      batchId,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    }
  },
})

export const listMemberStatusChanges = defineAction({
  name: "list_member_status_changes",
  admin: ["accounts", "portal"],
  title: "成員狀態異動紀錄",
  description:
    "Lists recent member status and cohort changes recorded in member_status_changes, newest first.",
  kind: "query",
  input: z.object({
    limit: z.number().int().min(1).max(200).default(100),
  }),
  run: async (_actor, { limit }) => {
    const rows = await db
      .select({
        id: memberStatusChanges.id,
        at: memberStatusChanges.at,
        via: memberStatusChanges.via,
        actorId: memberStatusChanges.actorId,
        actorName: user.name,
        targetKeycloakId: memberStatusChanges.targetKeycloakId,
        targetName: memberStatusChanges.targetName,
        targetUsername: memberStatusChanges.targetUsername,
        beforeStatus: memberStatusChanges.beforeStatus,
        afterStatus: memberStatusChanges.afterStatus,
        beforeCohort: memberStatusChanges.beforeCohort,
        afterCohort: memberStatusChanges.afterCohort,
        note: memberStatusChanges.note,
        batchId: memberStatusChanges.batchId,
        outcome: memberStatusChanges.outcome,
        error: memberStatusChanges.error,
      })
      .from(memberStatusChanges)
      .leftJoin(user, eq(user.id, memberStatusChanges.actorId))
      .orderBy(desc(memberStatusChanges.at))
      .limit(limit)

    return { changes: rows }
  },
})

export const listMemberOffboardings = defineAction({
  name: "list_member_offboardings",
  admin: ["accounts", "portal", "door", "meetings"],
  title: "成員離校清單",
  description:
    "Lists open and completed member offboarding checklists with each item's status and whether the current admin can execute or resolve it.",
  kind: "query",
  input: z.object({
    includeCompleted: z.boolean().default(true),
  }),
  run: async (actor, { includeCompleted }) => {
    const [apps, managedGroups, cases] = await Promise.all([
      adminAppsOf(actor),
      actorManagedGroupIds(actor.userId),
      db
        .select({
          id: memberOffboardings.id,
          targetKeycloakId: memberOffboardings.targetKeycloakId,
          targetUserId: memberOffboardings.targetUserId,
          targetName: memberOffboardings.targetName,
          targetUsername: memberOffboardings.targetUsername,
          targetEmail: memberOffboardings.targetEmail,
          startedBy: memberOffboardings.startedBy,
          starterName: user.name,
          startedAt: memberOffboardings.startedAt,
          completedAt: memberOffboardings.completedAt,
          note: memberOffboardings.note,
        })
        .from(memberOffboardings)
        .leftJoin(user, eq(user.id, memberOffboardings.startedBy))
        .where(
          includeCompleted ? undefined : isNull(memberOffboardings.completedAt)
        )
        .orderBy(
          sql`${memberOffboardings.completedAt} is not null`,
          desc(memberOffboardings.startedAt)
        )
        .limit(100),
    ])

    if (cases.length === 0) return { offboardings: [] }

    const items = await db
      .select({
        id: memberOffboardingItems.id,
        offboardingId: memberOffboardingItems.offboardingId,
        kind: memberOffboardingItems.kind,
        targetKey: memberOffboardingItems.targetKey,
        label: memberOffboardingItems.label,
        detail: memberOffboardingItems.detail,
        status: memberOffboardingItems.status,
        handledAt: memberOffboardingItems.handledAt,
        handlerName: user.name,
        error: memberOffboardingItems.error,
      })
      .from(memberOffboardingItems)
      .leftJoin(user, eq(user.id, memberOffboardingItems.handledBy))
      .where(
        inArray(
          memberOffboardingItems.offboardingId,
          cases.map((c) => c.id)
        )
      )

    const itemsByCase = new Map<string, typeof items>()
    for (const item of items) {
      itemsByCase.set(item.offboardingId, [
        ...(itemsByCase.get(item.offboardingId) ?? []),
        item,
      ])
    }

    return {
      offboardings: cases.map((c) => ({
        ...c,
        items: (itemsByCase.get(c.id) ?? []).map((item) => {
          const kind = item.kind as OffboardingItemKind
          return {
            id: item.id,
            kind,
            targetKey: item.targetKey,
            label: item.label,
            status: item.status as OffboardingItemStatus,
            handledAt: item.handledAt,
            handlerName: item.handlerName,
            error: item.error,
            canExecute: canExecuteKind(kind, item.detail, apps, managedGroups),
            canResolve: canResolveKind(kind, item.detail, apps, managedGroups),
          }
        }),
      })),
    }
  },
})

export const executeOffboardingItem = defineAction({
  name: "execute_offboarding_item",
  admin: ["accounts", "portal", "door", "meetings"],
  title: "執行離校項目",
  description:
    "Executes a single offboarding checklist item through its owning app's canonical action (Google group removal/addition, door card deletion, presenter removal, SSH grant revocation, admin revocation, or manual confirmation).",
  kind: "mutation",
  idempotent: true,
  confirm: true,
  input: z.object({ itemId: z.uuid() }),
  run: async (actor, { itemId }) => {
    const [item] = await db
      .select()
      .from(memberOffboardingItems)
      .where(eq(memberOffboardingItems.id, itemId))
      .limit(1)
    if (!item) throw new Refusal("找不到這個離校項目")
    if (item.status === "done") return { id: item.id, status: "done" as const }

    const kind = item.kind as OffboardingItemKind
    const [apps, managedGroups] = await Promise.all([
      adminAppsOf(actor),
      actorManagedGroupIds(actor.userId),
    ])
    if (!canExecuteKind(kind, item.detail, apps, managedGroups)) {
      throw new Refusal("你沒有執行這個項目的管理員權限")
    }

    const res = await runItemAction(actor, {
      id: item.id,
      offboardingId: item.offboardingId,
      kind,
      targetKey: item.targetKey,
      detail: item.detail,
    })
    if (res.status === "failed") {
      throw new Refusal(res.error ?? "執行失敗")
    }
    return { id: item.id, status: "done" as const }
  },
})

export const resolveOffboardingItem = defineAction({
  name: "resolve_offboarding_item",
  admin: ["accounts", "portal", "door", "meetings"],
  title: "標記離校項目狀態",
  description:
    "Marks an offboarding checklist item as kept (intentionally retained), done, or pending (reopened), and updates the parent offboarding completion state.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    itemId: z.uuid(),
    status: z.enum(["kept", "done", "pending"]),
  }),
  run: async (actor, { itemId, status }) => {
    const [item] = await db
      .select()
      .from(memberOffboardingItems)
      .where(eq(memberOffboardingItems.id, itemId))
      .limit(1)
    if (!item) throw new Refusal("找不到這個離校項目")

    const kind = item.kind as OffboardingItemKind
    const [apps, managedGroups] = await Promise.all([
      adminAppsOf(actor),
      actorManagedGroupIds(actor.userId),
    ])
    if (!canResolveKind(kind, item.detail, apps, managedGroups)) {
      throw new Refusal("你沒有權限變更這個離校項目的狀態")
    }

    await db.transaction(async (tx) => {
      await tx
        .update(memberOffboardingItems)
        .set({
          status,
          handledBy: status === "pending" ? null : actor.userId,
          handledAt: status === "pending" ? null : new Date(),
          error: null,
        })
        .where(eq(memberOffboardingItems.id, item.id))
      await syncOffboardingCompletion(tx, item.offboardingId)
    })

    return { id: item.id, status }
  },
})

export const setOffboardingMailRule = defineAction({
  name: "set_offboarding_mail_rule",
  admin: ["accounts", "portal"],
  title: "設定畢業預設群組信規則",
  description:
    "Sets or clears a default Google mailing-list action (remove on graduation or add to alumni list) used when opening a member offboarding checklist.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    groupId: z.string().min(1),
    action: z.enum(["remove", "add"]).nullable(),
  }),
  run: async (actor, { groupId, action }) => {
    const id = parseGroupId(groupId)
    if (!id) throw new Refusal("群組 id 格式不對")

    if (action === null) {
      await db
        .delete(memberOffboardingMailRules)
        .where(eq(memberOffboardingMailRules.groupId, id))
      return { groupId: id, action: null }
    }

    const api = groupsApiFromEnv()
    if (!api) throw new Refusal("Google 群組整合尚未設定")
    const group = await getGroup(api, id)
    if (!group || !isManageableGroup(group.email, api.domain)) {
      throw new Refusal("找不到這個群組或群組不可管理")
    }
    const [isPortal, managed] = await Promise.all([
      isAdmin(actor, "portal"),
      actorManagedGroupIds(actor.userId),
    ])
    if (!isPortal && !managed.has(group.id)) {
      throw new Refusal("你沒有這個群組信的管理權限")
    }

    await db
      .insert(memberOffboardingMailRules)
      .values({
        groupId: group.id,
        action,
        createdBy: actor.userId,
      })
      .onConflictDoUpdate({
        target: memberOffboardingMailRules.groupId,
        set: { action, createdBy: actor.userId, createdAt: new Date() },
      })

    return { groupId: group.id, action }
  },
})

export const memberLifecycleStatusLabels = MEMBER_STATUS_LABELS
