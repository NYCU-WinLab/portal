import { and, eq } from "drizzle-orm"
import { z } from "zod"

import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { open, seal } from "@/lib/calendar-crypto"
import { db } from "@/lib/db"
import { account, nextcloudLinks } from "@/lib/db/schema"
import {
  cleanPath,
  exchangeCode,
  LINK_EXPIRED,
  listFolder,
  type NextcloudToken,
  nextcloudConfigured,
  openFile,
  refreshToken,
  TokenRevoked,
} from "@/lib/nextcloud"

const path = z
  .string()
  .trim()
  .max(2000)
  .default("/")
  .transform((value, ctx) => {
    try {
      return cleanPath(value || "/")
    } catch {
      ctx.addIssue({ code: "custom", message: "路徑不對" })
      return z.NEVER
    }
  })

/** The Nextcloud user a member must link: sociallogin names Keycloak
 * users keycloak-<sub>. */
async function ownNextcloudUser(actor: Actor) {
  if (actor.service) throw new Refusal("只有成員本人能用")
  const [row] = await db
    .select({ sub: account.accountId })
    .from(account)
    .where(
      and(eq(account.userId, actor.userId), eq(account.providerId, "keycloak"))
    )
  if (!row) throw new Refusal("這個帳號沒有 Keycloak 登入")
  return `keycloak-${row.sub}`
}

const sealed = (token: NextcloudToken) => ({
  nextcloudUser: token.user,
  accessToken: seal(token.accessToken),
  refreshToken: seal(token.refreshToken),
  expiresAt: token.expiresAt,
  updatedAt: new Date(),
})

/** The member's token, refreshed when it ran out, or null when they have
 * not linked Nextcloud. The row stays locked while refreshing: Nextcloud
 * rotates refresh tokens, so two refreshes at once would lose the link. */
async function memberToken(actor: Actor): Promise<NextcloudToken | null> {
  const expected = await ownNextcloudUser(actor)
  let revoked = false
  const token = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(nextcloudLinks)
      .where(eq(nextcloudLinks.userId, actor.userId))
      .for("update")
    if (!row) return null
    // A link made for another Nextcloud user is never used.
    if (row.nextcloudUser !== expected) {
      revoked = true
      return null
    }
    const current = {
      accessToken: open(row.accessToken),
      refreshToken: open(row.refreshToken),
      expiresAt: row.expiresAt,
      user: row.nextcloudUser,
    }
    if (current.expiresAt.getTime() > Date.now()) return current
    let fresh: NextcloudToken
    try {
      fresh = await refreshToken(current.refreshToken)
    } catch (error) {
      if (!(error instanceof TokenRevoked)) throw error
      revoked = true
      return null
    }
    if (fresh.user !== expected) {
      revoked = true
      return null
    }
    await tx
      .update(nextcloudLinks)
      .set(sealed(fresh))
      .where(eq(nextcloudLinks.userId, actor.userId))
    return fresh
  })
  if (revoked) {
    await db
      .delete(nextcloudLinks)
      .where(eq(nextcloudLinks.userId, actor.userId))
    throw new Refusal(LINK_EXPIRED)
  }
  return token
}

/** Runs one read with a token of the member; a token Nextcloud no longer
 * takes ends the link. */
async function readWith<T>(
  actor: Actor,
  token: NextcloudToken,
  read: (token: NextcloudToken) => Promise<T>
): Promise<T> {
  try {
    return await read(token)
  } catch (error) {
    if (!(error instanceof TokenRevoked)) throw error
    await db
      .delete(nextcloudLinks)
      .where(eq(nextcloudLinks.userId, actor.userId))
    throw new Refusal(LINK_EXPIRED)
  }
}

/** Runs one read as the member, who must have linked Nextcloud. */
async function asMember<T>(
  actor: Actor,
  read: (token: NextcloudToken) => Promise<T>
): Promise<T> {
  const token = await memberToken(actor)
  if (!token) throw new Refusal("還沒有連結 Nextcloud")
  return readWith(actor, token, read)
}

export const listCloudFiles = defineAction({
  name: "list_cloud_files",
  title: "雲端檔案",
  description:
    "Lists one folder of the signed-in member's own Nextcloud files (nextcloud.winlab.tw), read with their own Nextcloud link, so it shows exactly what Nextcloud lets them see, including folders shared with them. path is the folder, '/' the top (default). Returns linked=false when the member has not linked Nextcloud on portal.winlab.tw/cloud yet; otherwise each entry's name, path, folder, size in bytes and modified time, folders first. A path the member cannot reach answers not found. Use get_cloud_file for a file's contents.",
  kind: "query",
  input: z.object({ path }),
  run: async (actor, { path }) => {
    const configured = nextcloudConfigured()
    const token = configured ? await memberToken(actor) : null
    if (!token) return { configured, linked: false as const, path, entries: [] }
    // One token read per listing: the row lock in memberToken would line
    // up the page's parallel prefetches.
    const entries = await readWith(actor, token, (t) => listFolder(t, path))
    return { configured, linked: true as const, path, entries }
  },
})

/** The largest file get_cloud_file returns; the page streams any size. */
const MCP_MAX_BYTES = 10 * 1024 * 1024

export const getCloudFile = defineAction({
  name: "get_cloud_file",
  title: "下載雲端檔案",
  description:
    "One file of the signed-in member's own Nextcloud files as base64 with its name and size, read with their own Nextcloud link (exactly what Nextcloud lets them read). path comes from list_cloud_files. Files over 10 MB are refused: the member downloads those on portal.winlab.tw/cloud.",
  kind: "query",
  input: z.object({ path }),
  run: (actor, { path }) =>
    asMember(actor, async (token) => {
      const { entry, response } = await openFile(token, path)
      if (entry.size > MCP_MAX_BYTES) {
        await response.body?.cancel()
        throw new Refusal("檔案超過 10 MB，請在網頁下載")
      }
      const body = Buffer.from(await response.arrayBuffer())
      if (body.length > MCP_MAX_BYTES)
        throw new Refusal("檔案超過 10 MB，請在網頁下載")
      return {
        name: entry.name,
        size: body.length,
        base64: body.toString("base64"),
      }
    }),
})

export const openCloudFile = defineAction({
  name: "open_cloud_file",
  title: "下載雲端檔案",
  description:
    "Opens one of the member's Nextcloud files for the download link on /cloud: its name, size and the body as a stream.",
  kind: "query",
  input: z.object({ path }),
  mcpExcludedBecause:
    "It returns a byte stream for the browser; agents read files with get_cloud_file.",
  run: (actor, { path }) =>
    asMember(actor, async (token) => {
      const { entry, response } = await openFile(token, path)
      return {
        name: entry.name,
        size: entry.size,
        body: response.body!,
      }
    }),
})

export const linkCloud = defineAction({
  name: "link_cloud",
  title: "連結 Nextcloud",
  description:
    "Finishes linking the member's own Nextcloud account, with the code Nextcloud sent back.",
  kind: "mutation",
  input: z.object({ code: z.string().min(1).max(512) }),
  mcpExcludedBecause:
    "Linking needs the member's own consent on Nextcloud's page in a browser.",
  run: async (actor, { code }) => {
    const expected = await ownNextcloudUser(actor)
    const token = await exchangeCode(code)
    // Signed in to Nextcloud as someone else in this browser: never keep a
    // link that would show another account's files.
    if (token.user !== expected)
      throw new Refusal("授權的 Nextcloud 帳號不是你的")
    const values = sealed(token)
    await db
      .insert(nextcloudLinks)
      .values({ userId: actor.userId, ...values })
      .onConflictDoUpdate({ target: nextcloudLinks.userId, set: values })
    return { linked: true }
  },
})

export const unlinkCloud = defineAction({
  name: "unlink_cloud",
  title: "取消連結 Nextcloud",
  description:
    "Removes the signed-in member's Nextcloud link from the portal. Their files in Nextcloud are untouched; the grant itself stays listed in Nextcloud's security settings until they remove it there.",
  kind: "mutation",
  idempotent: true,
  input: z.object({}),
  run: async (actor) => {
    await db
      .delete(nextcloudLinks)
      .where(eq(nextcloudLinks.userId, actor.userId))
    return { linked: false }
  },
})
