import { createHash, createHmac, timingSafeEqual } from "node:crypto"

import { parseKeys, signTicket, TTL } from "@/files/ticket"
import { Refusal } from "@/lib/refusal"

// The file service (files/), which keeps the bytes of the lab's own cloud.
// Portal signs what a browser or an agent may do there, and talks to it for
// small files and deletes. Off until FILES_URL and FILES_KEYS are set.

export const filesConfigured = () =>
  !!process.env.FILES_URL && !!process.env.FILES_KEYS

function config() {
  if (!filesConfigured()) throw new Error("The file service is not set up")
  const url = process.env.FILES_URL!.replace(/\/+$/, "")
  return {
    url,
    /** How this server reaches it, when that is not the public address. */
    internal: (process.env.FILES_INTERNAL_URL || url).replace(/\/+$/, ""),
    keys: parseKeys(process.env.FILES_KEYS),
  }
}

/** Asks the file service, which answers 503 while its storage is away. The
 * member hears that, and nothing here waits long for it. */
async function ask(path: string, init: RequestInit, seconds: number) {
  const response = await fetch(`${config().internal}${path}`, {
    ...init,
    signal: AbortSignal.timeout(seconds * 1000),
  }).catch(() => null)
  if (!response || response.status >= 500)
    throw new Refusal("雲端暫時連不上，請稍後再試")
  return response
}

export const newObjectId = () => crypto.randomUUID().replaceAll("-", "")

/** Where an upload goes, and a ticket for it that lasts a minute. */
export async function uploadTicket(id: string, size: number) {
  const { url, keys } = config()
  return {
    url: `${url}/uploads`,
    ticket: await signTicket(keys, { op: "upload", id, size }),
    expires_in: TTL.upload,
  }
}

/** An address that downloads one object as name, for five minutes. Refused
 * while the storage is away: the browser would leave the page for an error. */
export async function downloadUrl(id: string, name: string) {
  const { url, keys } = config()
  await ask("/healthz", {}, 5)
  const ticket = await signTicket(keys, { op: "download", id, name })
  return {
    url: `${url}/objects/${id}?ticket=${ticket}`,
    expires_in: TTL.download,
  }
}

/** Stores a small file in one request. */
export async function putObject(id: string, data: Uint8Array) {
  const { ticket } = await uploadTicket(id, data.length)
  const init = {
    method: "POST",
    headers: {
      "tus-resumable": "1.0.0",
      authorization: `Bearer ${ticket}`,
      "upload-length": String(data.length),
      "content-type": "application/offset+octet-stream",
    },
    body: data as BodyInit,
  }
  const response = await ask("/uploads", init, 60)
  if (
    response.status !== 201 ||
    response.headers.get("upload-offset") !== String(data.length)
  )
    throw new Error(`File service upload failed: ${response.status}`)
}

export async function readObject(id: string) {
  const { keys } = config()
  const ticket = await signTicket(keys, { op: "download", id, name: "file" })
  const response = await ask(`/objects/${id}?ticket=${ticket}`, {}, 60)
  if (!response.ok)
    throw new Error(`File service read failed: ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

/** Deletes the bytes, finished or not. Deleting them again is fine. */
export async function removeObject(id: string) {
  const authorization = `Bearer ${await signTicket(config().keys, { op: "delete", id })}`
  const response = await ask(
    `/objects/${id}`,
    { method: "DELETE", headers: { authorization } },
    10
  )
  if (response.status !== 204)
    throw new Error(`File service delete failed: ${response.status}`)
}

/** Keeps a list of every file beside them, one list a day. */
export async function putManifest(text: string) {
  const data = Buffer.from(text)
  const sha256 = createHash("sha256").update(data).digest("hex")
  const ticket = await signTicket(config().keys, {
    op: "manifest",
    id: newObjectId(),
    size: data.length,
    sha256,
  })
  const response = await ask(
    "/manifest",
    {
      method: "PUT",
      headers: { authorization: `Bearer ${ticket}` },
      body: data,
    },
    60
  )
  if (response.status !== 204)
    throw new Error(`File service manifest failed: ${response.status}`)
}

function linkMac(id: string) {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set")
  return createHmac("sha256", secret).update(`cloud-link:${id}`).digest()
}

/** The token of a share link: the link's id and an HMAC of it. The owner
 * can copy it again, and the links table alone opens nothing. */
export const linkToken = (id: string) =>
  `${id.replaceAll("-", "")}${linkMac(id).toString("base64url")}`

/** The link id in a genuine token, or null. */
export function linkIdOf(token: string) {
  const match =
    /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})([\w-]{43})$/.exec(
      token
    )
  if (!match) return null
  const id = match.slice(1, 6).join("-")
  const given = Buffer.from(match[6], "base64url")
  const right = linkMac(id)
  return given.length === right.length && timingSafeEqual(given, right)
    ? id
    : null
}
