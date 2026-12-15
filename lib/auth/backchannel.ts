import { and, eq, lt } from "drizzle-orm"
import { createRemoteJWKSet, jwtVerify } from "jose"

import { db } from "@/lib/db"
import { account, pushSubscriptions, session } from "@/lib/db/schema"

// OIDC back-channel logout: when a Keycloak session ends (the member signs
// out of Keycloak or another app on it, or an admin ends their sessions),
// Keycloak posts a signed logout token here and the portal ends all of the
// member's web sessions from before it, on every device. MCP and API keys are not sessions: they
// stop only when the member leaves the lab (lib/auth/member.ts).

const EVENT = "http://schemas.openid.net/event/backchannel-logout"

let keys: ReturnType<typeof createRemoteJWKSet> | null = null

/** A logout token Keycloak did not sign for this client, or a malformed one. */
export class BadLogoutToken extends Error {}

/** Verifies a logout token and ends its member's portal sessions; returns
 * how many ended. */
export async function backchannelLogout(token: string) {
  const issuer = process.env.KEYCLOAK_ISSUER
  const audience = process.env.KEYCLOAK_CLIENT_ID
  // Without an audience jose would skip that check.
  if (!issuer || !audience)
    throw new Error("KEYCLOAK_ISSUER and KEYCLOAK_CLIENT_ID must be set")
  keys ??= createRemoteJWKSet(
    new URL(`${issuer}/protocol/openid-connect/certs`)
  )
  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience,
    maxTokenAge: "5m",
  }).catch((error: unknown) => {
    throw new BadLogoutToken(
      error instanceof Error ? error.message : "invalid logout token"
    )
  })
  const events = payload.events as Record<string, unknown> | undefined
  if (!events || typeof events !== "object" || !(EVENT in events))
    throw new BadLogoutToken("not a back-channel logout event")
  // A logout token must not look like an ID token.
  if ("nonce" in payload) throw new BadLogoutToken("logout token has a nonce")
  if (!payload.sub) throw new BadLogoutToken("logout token names no subject")
  if (!payload.iat) throw new BadLogoutToken("logout token has no iat")
  const [link] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(
      and(
        eq(account.providerId, "keycloak"),
        eq(account.accountId, payload.sub)
      )
    )
  if (!link) return 0
  // Only sessions from before the logout: a token delivered again, or
  // replayed, must not end a session made by signing in after it.
  const ended = await db
    .delete(session)
    .where(
      and(
        eq(session.userId, link.userId),
        // iat counts whole seconds: the whole second of the logout counts.
        lt(session.createdAt, new Date(((payload.iat ?? 0) + 1) * 1000))
      )
    )
    .returning({ id: session.id })
  // Signed out everywhere: no device keeps showing their notifications.
  if (ended.length)
    await db
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, link.userId))
  return ended.length
}
