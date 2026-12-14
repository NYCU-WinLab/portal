// Nextcloud (nextcloud.winlab.tw) as the signed-in member. Each member
// links their own Nextcloud account through Nextcloud's OAuth2 provider,
// so every read carries that member's token and Nextcloud itself decides
// what they may see: never a shared service account. Only GET and
// PROPFIND leave this module; the token could write, so reading only is
// enforced here (memberFetch).

import { randomBytes } from "node:crypto"

import { Refusal } from "@/lib/refusal"

function config() {
  const url = process.env.NEXTCLOUD_URL
  const clientId = process.env.NEXTCLOUD_OAUTH_CLIENT_ID
  const clientSecret = process.env.NEXTCLOUD_OAUTH_CLIENT_SECRET
  const site = process.env.BETTER_AUTH_URL
  if (!url || !clientId || !clientSecret || !site)
    throw new Error("Nextcloud 連結還沒設定")
  return {
    base: url.replace(/\/$/, ""),
    clientId,
    clientSecret,
    redirectUri: `${site.replace(/\/$/, "")}/cloud/callback`,
  }
}

export const nextcloudConfigured = () =>
  Boolean(
    process.env.NEXTCLOUD_URL &&
    process.env.CALENDAR_SECRET &&
    process.env.NEXTCLOUD_OAUTH_CLIENT_ID &&
    process.env.NEXTCLOUD_OAUTH_CLIENT_SECRET
  )

/** The cookie that carries the OAuth state and the member it was made
 * for. On an https site a __Host- cookie, which another *.winlab.tw site
 * cannot set for this host. */
export function stateCookie() {
  const secure = (process.env.BETTER_AUTH_URL ?? "").startsWith("https://")
  return {
    name: secure ? "__Host-cloud_state" : "cloud_state",
    options: {
      httpOnly: true,
      secure,
      sameSite: "lax" as const,
      path: "/",
      maxAge: 600,
    },
  }
}

export const newState = () => randomBytes(24).toString("base64url")

/** Nextcloud's page where the member grants the portal access. */
export function authorizeUrl(state: string) {
  const { base, clientId, redirectUri } = config()
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
  })
  return `${base}/index.php/apps/oauth2/authorize?${query}`
}

export const LINK_FAILURES = {
  "not-configured": "Nextcloud 連結還沒設定",
  state: "連結逾時或來源不符，請再試一次",
  denied: "Nextcloud 沒有授權",
  account: "授權的 Nextcloud 帳號不是你的，請先登出 Nextcloud 再連結",
  failed: "連結失敗，請再試一次",
} as const

/** What a member sees when their link stopped working. */
export const LINK_EXPIRED = "Nextcloud 連結已失效，請重新連結"

/** Nextcloud refused the token: the link is gone (revoked in Nextcloud's
 * security settings, or the refresh token already used). */
export class TokenRevoked extends Error {
  constructor() {
    super(LINK_EXPIRED)
  }
}

export type NextcloudToken = {
  accessToken: string
  refreshToken: string
  expiresAt: Date
  /** The Nextcloud user id the token acts as, from the token answer. */
  user: string
}

async function token(params: Record<string, string>): Promise<NextcloudToken> {
  const { base, clientId, clientSecret, redirectUri } = config()
  const response = await fetch(`${base}/index.php/apps/oauth2/api/v1/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...params,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  })
  if (response.status === 400 || response.status === 401) {
    // Nextcloud answers invalid_request or invalid_grant for a code or a
    // refresh token it does not know; invalid_client is the portal's own
    // configuration, which must not unlink anyone.
    const answer = (await response.json().catch(() => null)) as {
      error?: string
    } | null
    if (answer?.error !== "invalid_client") throw new TokenRevoked()
  }
  if (!response.ok) throw new Error(`Nextcloud token: ${response.status}`)
  const body = (await response.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    user_id?: string
  }
  if (!body.access_token || !body.refresh_token || !body.user_id)
    throw new Error("Nextcloud token answer is missing fields")
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    // A minute early, so a token is never used in its last seconds.
    expiresAt: new Date(Date.now() + ((body.expires_in ?? 3600) - 60) * 1000),
    user: body.user_id,
  }
}

export const exchangeCode = (code: string) =>
  token({ grant_type: "authorization_code", code })

/** Nextcloud rotates refresh tokens: the old one stops working, so the
 * caller must store the answer before anything else uses the link. */
export const refreshToken = (refresh: string) =>
  token({ grant_type: "refresh_token", refresh_token: refresh })

/** A folder or file path in the member's files, as URL segments. Refuses
 * anything that climbs up or is not plain text. */
function segments(path: string) {
  if (
    path.length > 2000 ||
    /[\u0000-\u001f\u007f\\]/.test(path) ||
    !path.startsWith("/")
  )
    throw new Refusal("路徑不對")
  const parts = path.split("/").filter(Boolean)
  if (parts.some((part) => part === "." || part === ".."))
    throw new Refusal("路徑不對")
  return parts.map(encodeURIComponent)
}

/** "/a/b/" and "a//b" both become "/a/b"; the top is "/". */
export function cleanPath(path: string) {
  const parts = segments(path.startsWith("/") ? path : `/${path}`)
  return `/${parts.map(decodeURIComponent).join("/")}`
}

function memberUrl(user: string, path: string) {
  const { base } = config()
  return `${base}/remote.php/dav/files/${encodeURIComponent(user)}/${segments(path).join("/")}`
}

/** Every request made with a member's token goes through here. A stream
 * (a download) has 15 seconds to answer, then no limit while its body flows:
 * a slow download is not cut, and the member closing it cancels the body,
 * which closes the request to Nextcloud. */
async function memberFetch(
  token: NextcloudToken,
  method: "GET" | "PROPFIND",
  url: string,
  init: { headers?: Record<string, string>; body?: string; stream?: true }
) {
  if (!url.startsWith(`${config().base}/remote.php/dav/files/`))
    throw new Error("Nextcloud URL not allowed")
  const abort = new AbortController()
  const timer = setTimeout(
    () => abort.abort(new Error("Nextcloud did not answer")),
    15_000
  )
  try {
    const response = await fetch(url, {
      method,
      body: init.body,
      signal: abort.signal,
      // A redirect could carry the token somewhere else.
      redirect: "error",
      headers: {
        ...init.headers,
        authorization: `Bearer ${token.accessToken}`,
      },
    })
    if (init.stream) clearTimeout(timer)
    else
      // Not a stream: the answer is read whole, still within the 15 seconds.
      return new Response(await response.text(), {
        status: response.status,
        headers: response.headers,
      })
    return response
  } finally {
    clearTimeout(timer)
  }
}

export type CloudEntry = {
  name: string
  path: string
  folder: boolean
  /** Bytes; a folder's total. */
  size: number
  modified: string
}

const tag = (xml: string, name: string) =>
  new RegExp(
    `<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`
  ).exec(xml)?.[1] ?? ""

const unescapeXml = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")

const PROPS = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><oc:size/></d:prop></d:propfind>`

function modified(text: string) {
  const date = new Date(text)
  return (Number.isNaN(date.getTime()) ? new Date(0) : date).toISOString()
}

/** The entries of a multistatus answer, with paths relative to the
 * member's files. Entries outside them are skipped. */
export function entriesOf(xml: string, user: string): CloudEntry[] {
  const prefix = `/remote.php/dav/files/${user}`
  const entries: CloudEntry[] = []
  for (const block of xml.split(/<\/(?:\w+:)?response>/)) {
    const raw = tag(block, "href")
    if (!raw) continue
    let href: string
    try {
      href = decodeURIComponent(unescapeXml(raw))
    } catch {
      continue
    }
    const at = href.indexOf(prefix)
    if (at < 0) continue
    const own = href.slice(at + prefix.length)
    if (own && !own.startsWith("/")) continue
    const path = own.replace(/\/$/, "") || "/"
    const folder = /<(?:\w+:)?collection\s*\/>/.test(tag(block, "resourcetype"))
    entries.push({
      name: path === "/" ? "/" : (path.split("/").pop() ?? path),
      path,
      folder,
      // oc:size is a folder's total; getcontentlength only a file's.
      size:
        Number(tag(block, "getcontentlength")) ||
        Number(tag(block, "size")) ||
        0,
      modified: modified(tag(block, "getlastmodified")),
    })
  }
  return entries
}

/** Another member's path and a missing one look the same: not found. */
const notFound = (status: number) => status === 404 || status === 403

/** The folders first, then files, each by name. */
export async function listFolder(token: NextcloudToken, path: string) {
  const url = memberUrl(token.user, path)
  const response = await memberFetch(
    token,
    "PROPFIND",
    url.endsWith("/") ? url : `${url}/`,
    { headers: { depth: "1", "content-type": "application/xml" }, body: PROPS }
  )
  if (response.status === 401) throw new TokenRevoked()
  if (notFound(response.status)) throw new Refusal("找不到這個資料夾")
  if (response.status !== 207)
    throw new Error(`Nextcloud PROPFIND: ${response.status}`)
  const entries = entriesOf(await response.text(), token.user)
  const self = entries.find((entry) => entry.path === path)
  if (self && !self.folder) throw new Refusal("這是檔案，不是資料夾")
  return entries
    .filter((entry) => entry.path !== path)
    .sort(
      (a, b) =>
        Number(b.folder) - Number(a.folder) ||
        a.name.localeCompare(b.name, "zh-Hant")
    )
}

/** One file's answer from Nextcloud, body unread, for the caller to
 * stream, with its name and size. Folders and missing paths are refused
 * alike. */
export async function openFile(token: NextcloudToken, path: string) {
  if (path === "/") throw new Refusal("找不到這個檔案")
  const stat = await memberFetch(
    token,
    "PROPFIND",
    memberUrl(token.user, path),
    { headers: { depth: "0", "content-type": "application/xml" }, body: PROPS }
  )
  if (stat.status === 401) throw new TokenRevoked()
  if (notFound(stat.status)) throw new Refusal("找不到這個檔案")
  if (stat.status !== 207) throw new Error(`Nextcloud PROPFIND: ${stat.status}`)
  const [entry] = entriesOf(await stat.text(), token.user)
  if (!entry || entry.folder || entry.path !== path)
    throw new Refusal("找不到這個檔案")
  const response = await memberFetch(
    token,
    "GET",
    memberUrl(token.user, path),
    // Raw bytes, so the size the member sees is the file's.
    { headers: { "accept-encoding": "identity" }, stream: true }
  )
  if (response.status === 401) throw new TokenRevoked()
  if (notFound(response.status)) throw new Refusal("找不到這個檔案")
  if (!response.ok || !response.body)
    throw new Error(`Nextcloud GET: ${response.status}`)
  return { entry, response }
}
