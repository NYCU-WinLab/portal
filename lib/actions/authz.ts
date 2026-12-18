import { Refusal } from "@/lib/refusal"
import { and, eq, inArray } from "drizzle-orm"
import { forbidden } from "next/navigation"

import type { Actor } from "@/lib/actions/define"
import {
  type AdminApp,
  adminAppKeys,
  adminApps,
  ownAdminsOnly,
} from "@/lib/apps"
import { db } from "@/lib/db"
import { admins } from "@/lib/db/schema"

/** One app's admin, or any one of several. */
export type AdminRequirement = AdminApp | readonly AdminApp[]

const requiredApps = (req: AdminRequirement): readonly AdminApp[] =>
  typeof req === "string" ? [req] : req

/** Whether the member administers app, directly or as a portal admin
 * (except for the apps in ownAdminsOnly). */
export async function isAdmin(actor: Actor, app: AdminRequirement) {
  // Stanny acts with the member's own rights only (lib/actions/stanny.ts).
  if (actor.agent) return false
  const list = requiredApps(app)
  if (list.length === 0) return false
  const allowed = new Set<AdminApp>()
  for (const target of list) {
    allowed.add(target)
    if (target !== "portal" && !ownAdminsOnly.includes(target))
      allowed.add("portal")
  }
  const [row] = await db
    .select({ app: admins.app })
    .from(admins)
    .where(
      and(eq(admins.userId, actor.userId), inArray(admins.app, [...allowed]))
    )
    .limit(1)
  return Boolean(row)
}

/** The one check every admin-only action starts with. */
export async function requireAdmin(actor: Actor, app: AdminRequirement) {
  if (!(await isAdmin(actor, app))) {
    const names = requiredApps(app)
      .map((a) => adminApps[a])
      .join(" 或 ")
    throw new Refusal(`需要 ${names} 管理員權限`)
  }
}

/** Every app the member administers, by the same rule as isAdmin: what
 * the home page and the app navs show them. */
export async function adminAppsOf(actor: Actor) {
  if (actor.agent) return new Set<AdminApp>()
  const rows = await db
    .select({ app: admins.app })
    .from(admins)
    .where(eq(admins.userId, actor.userId))
  const direct = new Set(rows.map((row) => row.app as AdminApp))
  return new Set(
    adminAppKeys.filter(
      (app) =>
        direct.has(app) ||
        (direct.has("portal") && !ownAdminsOnly.includes(app))
    )
  )
}

/** Whether a set of administered apps satisfies a requirement. */
export function hasAdmin(
  apps: ReadonlySet<AdminApp>,
  required?: AdminRequirement
): boolean {
  if (!required) return true
  return typeof required === "string"
    ? apps.has(required)
    : required.some((app) => apps.has(app))
}

/** An entry a member sees only as an admin of app; hiding it is only for
 * the eye, the page and its actions check again. */
export type Gated = { admin?: AdminRequirement }

export const visibleTo = <T extends Gated>(apps: Set<AdminApp>, items: T[]) =>
  items.filter((item) => hasAdmin(apps, item.admin))

/** The guard of an admin-only page: the 403 page (app/forbidden.tsx) for
 * anyone else, never a silent redirect. */
export async function requireAdminPage(actor: Actor, app: AdminRequirement) {
  if (!(await isAdmin(actor, app))) forbidden()
}
