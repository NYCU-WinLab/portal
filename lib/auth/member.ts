import { and, eq, gt } from "drizzle-orm"

import { db } from "@/lib/db"
import {
  account,
  apnsDevices,
  calendarLinks,
  calendarSources,
  oauthRefreshToken,
  pushSubscriptions,
  session,
} from "@/lib/db/schema"
import { findKeycloakUser } from "@/lib/keycloak"
import { emitErrorLog } from "@/lib/otel"

// MCP access tokens are JWTs checked against the JWKS alone, and refresh
// tokens keep renewing them, so leaving the lab would not end MCP access.
// /mcp asks this on every call instead: is the member still an enabled
// account in Keycloak (realm winlab)? Someone who left loses access within
// the cache window, and their refresh tokens and sessions are deleted so
// they cannot come back without signing in through Keycloak again.

const CHECK_EVERY_MS = 5 * 60 * 1000
// While Keycloak is unreachable, a member seen recently keeps access.
const TRUST_WHILE_DOWN_MS = 60 * 60 * 1000
// More gone in one sweep than this, and the sweep ends nobody's sessions.
const MAX_GONE_PER_SWEEP = 3

const seen = new Map<string, { member: boolean; at: number }>()

async function lookup(userId: string) {
  const [link] = await db
    .select({ sub: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "keycloak")))
  const keycloakUser = link ? await findKeycloakUser(link.sub) : null
  if (!keycloakUser) return false
  // Anything but a plain yes or no is no answer: never a reason to end
  // someone's sessions.
  if (typeof keycloakUser.enabled !== "boolean")
    throw new Error("Keycloak answered without enabled")
  return keycloakUser.enabled
}

export async function isLabMember(userId: string): Promise<boolean> {
  const last = seen.get(userId)
  if (last && Date.now() - last.at < CHECK_EVERY_MS) return last.member

  let member: boolean
  try {
    member = await lookup(userId)
  } catch (error) {
    if (last?.member && Date.now() - last.at < TRUST_WHILE_DOWN_MS) return true
    throw error
  }
  await remember(userId, member)
  return member
}

/**
 * The same question for the physical door: asked of Keycloak every time,
 * with no cache and no grace while Keycloak is down (it throws then), so a
 * member disabled a second ago cannot open the door.
 */
export async function isLabMemberNow(userId: string): Promise<boolean> {
  const member = await lookup(userId)
  await remember(userId, member)
  return member
}

/**
 * Every few minutes: asks Keycloak about each member who has a live web
 * session, so someone removed or disabled there loses their sessions and
 * refresh tokens without waiting for their next /mcp call. Keycloak being
 * unreachable changes nothing; the next sweep asks again.
 */
export async function sweepMembers() {
  const live = await db
    .selectDistinct({ userId: session.userId })
    .from(session)
    .where(gt(session.expiresAt, new Date()))
  const gone: string[] = []
  for (const { userId } of live)
    if (!(await lookup(userId).catch(() => true))) gone.push(userId)
  // Many members leaving at once is more likely Keycloak answering wrong
  // than people leaving: end nobody's sessions, and say so.
  if (gone.length > MAX_GONE_PER_SWEEP) {
    emitErrorLog(new Error("member sweep stopped: too many gone at once"), {
      "members.gone": gone.length,
      "members.live": live.length,
    })
    return 0
  }
  for (const userId of gone) await remember(userId, false)
  return gone.length
}

/** Starts the sweep; called once per server process. */
export function startMemberSweep() {
  // A slow Keycloak can make one run outlast the interval: skip, never stack.
  let running = false
  const run = () => {
    if (running) return
    running = true
    void sweepMembers()
      .catch(() => {})
      .finally(() => (running = false))
  }
  setInterval(run, CHECK_EVERY_MS).unref()
  run()
}

async function remember(userId: string, member: boolean) {
  seen.set(userId, { member, at: Date.now() })
  if (!member) {
    await db.transaction(async (tx) => {
      await tx
        .delete(oauthRefreshToken)
        .where(eq(oauthRefreshToken.userId, userId))
      await tx.delete(session).where(eq(session.userId, userId))
      // Their devices stop getting the lab's notifications.
      await tx
        .delete(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, userId))
      await tx.delete(apnsDevices).where(eq(apnsDevices.userId, userId))
      // Their linked calendar stops showing to the lab with them.
      await tx.delete(calendarLinks).where(eq(calendarLinks.userId, userId))
      await tx.delete(calendarSources).where(eq(calendarSources.userId, userId))
    })
  }
}
