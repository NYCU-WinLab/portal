import { Refusal } from "./define"
import { and, asc, eq, notInArray } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { adminAppKeys, adminApps, ownAdminsOnly } from "@/lib/apps"
import { db } from "@/lib/db"
import { account, admins, memberAvatars, user } from "@/lib/db/schema"
import { enabledAccountIds, systemAccountIds } from "@/lib/keycloak"

export const listMembers = defineAction({
  name: "list_members",
  title: "成員名單",
  description:
    "Every lab member on the portal: id, name (Chinese), account name, email and avatar (the version of their picture, null without one; show it from /avatars/<id>?v=<avatar>), sorted by name. active is false for someone whose account is disabled (they left): they cannot be sent messages or tasks. Accounts Keycloak marks as not people (the /system group: bots, shared and test accounts) are left out; signed in as one of those, the list holds only them. Use it to find a member's id for other tools.",
  kind: "query",
  input: z.object({}),
  // The one filter between people and /system accounts: pickers, name lookup
  // and everything that takes a member by name go through this list, so
  // members never meet a test account, and a test account reaches only its
  // own kind.
  run: async (actor) => {
    const [rows, system, enabled] = await Promise.all([
      db
        .select({
          id: user.id,
          name: user.name,
          username: user.username,
          email: user.email,
          sub: account.accountId,
          avatar: memberAvatars.version,
        })
        .from(user)
        .leftJoin(memberAvatars, eq(memberAvatars.userId, user.id))
        .leftJoin(
          account,
          and(eq(account.userId, user.id), eq(account.providerId, "keycloak"))
        )
        .orderBy(asc(user.name)),
      // Keycloak being down shows everyone rather than no one.
      systemAccountIds().catch(() => new Set<string>()),
      // Unknown while Keycloak is down: whoever acts on it asks again.
      enabledAccountIds().catch(() => null),
    ])
    const isSystem = (row: { sub: string | null }) =>
      !!row.sub && system.has(row.sub)
    const viewer = rows.some((r) => r.id === actor.userId && isSystem(r))
    return rows
      .filter((row) => isSystem(row) === viewer)
      .map(({ id, name, username, email, avatar, sub }) => ({
        id,
        name,
        username,
        email,
        avatar,
        active: !sub || !enabled || enabled.has(sub),
      }))
  },
})

export const listAdmins = defineAction({
  name: "list_admins",
  title: "管理員名單",
  description: `Who administers which app, grouped by app. Apps: ${adminAppKeys.map((app) => `${app} (${adminApps[app]})`).join(", ")}. A portal admin administers every app except ${ownAdminsOnly.map((app) => app).join(", ")}, which only its own admins run.`,
  kind: "query",
  input: z.object({}),
  run: async () => {
    const rows = await db
      .select({ app: admins.app, userId: user.id, name: user.name })
      .from(admins)
      .innerJoin(user, eq(user.id, admins.userId))
      .orderBy(asc(user.name))
    return {
      apps: adminAppKeys.map((app) => ({
        app,
        label: adminApps[app],
        admins: rows
          .filter((row) => row.app === app)
          .map(({ userId, name }) => ({ userId, name })),
      })),
    }
  },
})

const grantInput = z.object({
  userId: z.uuid("請選擇成員"),
  app: z.enum(adminAppKeys, "請選擇 app"),
})

export const grantAdmin = defineAction({
  name: "grant_admin",
  admin: "portal",
  title: "新增管理員",
  description:
    "Makes a member an admin of one app. Only portal admins can. userId comes from list_members; app is one of the keys list_admins shows.",
  kind: "mutation",
  input: grantInput,
  run: async (actor, { userId, app }) => {
    return db.transaction(async (tx) => {
      // Locking the member serializes every grant for them, so a portal
      // grant and an app grant at once cannot leave a stray app row.
      const [member] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, userId))
        .for("update")
      if (!member) throw new Refusal("找不到成員")
      const [portalRow] = await tx
        .select({ app: admins.app })
        .from(admins)
        .where(and(eq(admins.userId, userId), eq(admins.app, "portal")))
      if (app !== "portal" && !ownAdminsOnly.includes(app) && portalRow)
        throw new Refusal("他是 Portal 管理員，已經管得到這個 app")
      const [added] = await tx
        .insert(admins)
        .values({ userId, app, grantedBy: actor.userId })
        .onConflictDoNothing()
        .returning({ app: admins.app })
      if (!added) throw new Refusal(`已經是 ${adminApps[app]} 管理員了`)
      // A portal admin already runs the other apps; drop those rows and
      // keep the ones portal rank does not cover.
      if (app === "portal")
        await tx
          .delete(admins)
          .where(
            and(
              eq(admins.userId, userId),
              notInArray(admins.app, ["portal", ...ownAdminsOnly])
            )
          )
      return { userId, app }
    })
  },
})

export const revokeAdmin = defineAction({
  name: "revoke_admin",
  admin: "portal",
  title: "移除管理員",
  description:
    "Removes a member's admin role for one app. Only portal admins can, and the last portal admin cannot be removed.",
  kind: "mutation",
  idempotent: true,
  input: grantInput,
  run: async (actor, { userId, app }) => {
    return db.transaction(async (tx) => {
      if (app === "portal") {
        // Lock the portal rows so two revokes at once cannot both pass.
        const portalAdmins = await tx
          .select({ userId: admins.userId })
          .from(admins)
          .where(eq(admins.app, "portal"))
          .for("update")
        if (!portalAdmins.some((row) => row.userId === userId))
          throw new Refusal("他不是 Portal 管理員")
        if (portalAdmins.length <= 1)
          throw new Refusal("至少要留 1 位 Portal 管理員")
      }
      const removed = await tx
        .delete(admins)
        .where(and(eq(admins.userId, userId), eq(admins.app, app)))
        .returning({ app: admins.app })
      if (removed.length === 0)
        throw new Refusal(`他不是 ${adminApps[app]} 管理員`)
      return { userId, app }
    })
  },
})
