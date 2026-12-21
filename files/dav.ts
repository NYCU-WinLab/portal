import { randomUUID } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"
import { finished, pipeline } from "node:stream/promises"

// WebDAV (RFC 4918), so members mount the cloud as a network drive in
// Finder, Windows Explorer and other clients (issue 720). This file speaks
// the protocol only; who may do what, and where the bytes go, is the
// backend's (dav-portal.ts in production, a memory tree in tests).

export type DavEntry = {
  name: string
  kind: "folder" | "file"
  size: number
  modified: Date
  created: Date
  /** Changes whenever the content does. */
  etag: string
}

/** A failure with the status the client gets. */
export class DavError extends Error {
  constructor(
    readonly status: number,
    message = ""
  ) {
    super(message)
  }
}

/** What one signed-in member may do. Every path is the list of names below
 * the drive's root, already decoded and NFC. */
export interface DavSession {
  /** The entry, or null when there is none (or the member may not see it). */
  stat(path: string[]): Promise<DavEntry | null>
  /** The entries in a folder. */
  list(path: string[]): Promise<DavEntry[]>
  quota(): Promise<{ used: number; available: number }>
  /** The bytes of a file, the whole file or one range. */
  read(
    path: string[],
    range?: { start: number; end: number }
  ): Promise<Readable>
  /** Stores a file of exactly size bytes, replacing one of that name.
   * created: there was no file of that name before. */
  write(
    path: string[],
    size: number,
    body: Readable
  ): Promise<{ created: boolean }>
  mkcol(path: string[]): Promise<void>
  /** Moves an entry to the trash. */
  remove(path: string[]): Promise<void>
  /** created: nothing was at to before. Overwrite false refuses then. */
  move(
    from: string[],
    to: string[],
    overwrite: boolean
  ): Promise<{ created: boolean }>
  copy(
    from: string[],
    to: string[],
    overwrite: boolean
  ): Promise<{ created: boolean }>
}

export interface DavBackend {
  /** The member these credentials belong to, or null. */
  signIn(user: string, password: string): Promise<DavSession | null>
}

/** Files that Finder and Explorer make for themselves: kept beside the
 * cloud for a while, never stored, listed or counted (sabre does the same). */
export const LITTER =
  /^(\._.*|\.DS_Store|\.localized|Thumbs\.db|desktop\.ini|\.TemporaryItems|\.Trashes|\.fseventsd|\.Spotlight-V100|\.metadata_never_index.*)$/i
const LITTER_MAX = 256 * 1024
const LITTER_TTL = 60 * 60 * 1000
const LITTER_PER_MEMBER = 2000

/** Failed sign-ins: this many in the window closes the door for the rest of
 * it, per address and per user name. */
const FAILS = 10
const FAIL_WINDOW = 15 * 60 * 1000

const LOCK_SECONDS = 3600

export type DavConfig = {
  backend: DavBackend
  /** The client's address, as the proxy in front reports it. */
  ip?: (req: IncomingMessage) => string
  log?: (event: string, fields?: Record<string, unknown>) => void
  now?: () => number
}

const xmlEscape = (value: string) =>
  value.replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!
  )

const hrefOf = (path: string[], folder: boolean) =>
  "/" +
  path.map((name) => encodeURIComponent(name)).join("/") +
  (folder && path.length ? "/" : "")

/** The names in a URL path, or null when it is not one we serve. */
export function parsePath(raw: string): string[] | null {
  const names: string[] = []
  for (const part of raw.split("/")) {
    if (part === "") continue
    let name: string
    try {
      name = decodeURIComponent(part).normalize("NFC")
    } catch {
      return null
    }
    if (name === "." || name === ".." || name.includes("/")) return null
    if (/[\x00-\x1f]/.test(name)) return null
    names.push(name)
  }
  return names
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function basicAuth(header: string | undefined) {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header ?? "")
  if (!match) return null
  const text = Buffer.from(match[1], "base64").toString("utf8")
  const at = text.indexOf(":")
  if (at < 0) return null
  return { user: text.slice(0, at), password: text.slice(at + 1) }
}

const httpDate = (date: Date) => date.toUTCString()

function entryXml(
  path: string[],
  entry: DavEntry,
  quota?: { used: number; available: number }
) {
  const folder = entry.kind === "folder"
  const props = [
    `<D:displayname>${xmlEscape(entry.name)}</D:displayname>`,
    folder
      ? "<D:resourcetype><D:collection/></D:resourcetype>"
      : "<D:resourcetype/>",
    `<D:creationdate>${entry.created.toISOString()}</D:creationdate>`,
    `<D:getlastmodified>${httpDate(entry.modified)}</D:getlastmodified>`,
    `<D:getetag>"${xmlEscape(entry.etag)}"</D:getetag>`,
    "<D:supportedlock><D:lockentry><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry></D:supportedlock>",
    "<D:lockdiscovery/>",
  ]
  if (!folder)
    props.push(
      `<D:getcontentlength>${entry.size}</D:getcontentlength>`,
      "<D:getcontenttype>application/octet-stream</D:getcontenttype>"
    )
  if (quota)
    props.push(
      `<D:quota-used-bytes>${quota.used}</D:quota-used-bytes>`,
      `<D:quota-available-bytes>${quota.available}</D:quota-available-bytes>`
    )
  return `<D:response><D:href>${hrefOf(path, folder)}</D:href><D:propstat><D:prop>${props.join("")}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
}

const multistatus = (parts: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">${parts.join("")}</D:multistatus>`

/** One range of a file, null for the whole file, or "bad". */
function parseRange(header: string | undefined, size: number) {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]))
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start > end || start >= size) return "bad" as const
  return { start, end }
}

async function drain(req: IncomingMessage, max = 1024 * 1024) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length
    if (size > max) throw new DavError(413)
    parts.push(part)
  }
  return Buffer.concat(parts)
}

type Litter = { data: Buffer; modified: Date }
type Lock = { token: string; path: string; owner: string; expires: number }

/**
 * The WebDAV side of the file service. handle() answers one request at
 * the drive's root (/). Locks are kept in memory and only reported, never
 * enforced: Finder and Explorer mount read-only without them, and the
 * cloud keeps an earlier version in the trash instead.
 */
export function createDav(config: DavConfig) {
  const now = config.now ?? Date.now
  const ipOf = config.ip ?? ((req) => req.socket.remoteAddress ?? "")
  const log =
    config.log ??
    ((event, fields) => console.log(JSON.stringify({ event, ...fields })))
  const failures = new Map<string, number[]>()
  const litter = new Map<string, Map<string, Litter>>()
  const locks = new Map<string, Lock>()

  const recentFails = (key: string) => {
    const since = now() - FAIL_WINDOW
    const kept = (failures.get(key) ?? []).filter((t) => t > since)
    if (kept.length) failures.set(key, kept)
    else failures.delete(key)
    return kept
  }
  const fail = (key: string) => failures.set(key, [...recentFails(key), now()])

  /** Litter of one member, by the lowercased path. */
  const litterOf = (user: string) => {
    let mine = litter.get(user)
    if (!mine) litter.set(user, (mine = new Map()))
    const old = now() - LITTER_TTL
    for (const [key, item] of mine)
      if (item.modified.getTime() < old) mine.delete(key)
    return mine
  }
  const litterKey = (path: string[]) => path.join("/").toLowerCase()
  const isLitter = (path: string[]) =>
    path.length > 0 && LITTER.test(path.at(-1)!)
  const litterEntry = (name: string, item: Litter): DavEntry => ({
    name,
    kind: "file",
    size: item.data.length,
    modified: item.modified,
    created: item.modified,
    etag: `litter-${item.modified.getTime()}-${item.data.length}`,
  })

  const send = (
    res: ServerResponse,
    status: number,
    body = "",
    headers: Record<string, string> = {}
  ) => {
    res.writeHead(status, {
      ...(body && { "content-type": "text/plain; charset=utf-8" }),
      ...headers,
    })
    res.end(body)
  }
  const sendXml = (res: ServerResponse, status: number, xml: string) => {
    res.writeHead(status, { "content-type": "application/xml; charset=utf-8" })
    res.end(xml)
  }

  /** The target of Destination, as names below the root. */
  function destination(req: IncomingMessage) {
    const header = req.headers.destination
    const value = Array.isArray(header) ? header[0] : header
    if (!value) throw new DavError(400, "Destination is missing\n")
    let url: URL
    try {
      url = new URL(value, `http://${req.headers.host ?? "drive"}`)
    } catch {
      throw new DavError(400, "Destination is not a URL\n")
    }
    if (req.headers.host && url.host !== req.headers.host)
      throw new DavError(502, "Destination is another server\n")
    const path = parsePath(url.pathname)
    if (!path) throw new DavError(400, "Destination is not a path here\n")
    return path
  }

  async function propfind(
    req: IncomingMessage,
    res: ServerResponse,
    session: DavSession,
    user: string,
    path: string[]
  ) {
    await drain(req)
    const depth = req.headers.depth === "0" ? 0 : 1
    if (isLitter(path)) {
      const item = litterOf(user).get(litterKey(path))
      if (!item) return send(res, 404)
      return sendXml(
        res,
        207,
        multistatus([entryXml(path, litterEntry(path.at(-1)!, item))])
      )
    }
    const entry = await session.stat(path)
    if (!entry) return send(res, 404)
    const quota = entry.kind === "folder" ? await session.quota() : undefined
    const parts = [entryXml(path, entry, quota)]
    if (depth === 1 && entry.kind === "folder") {
      for (const child of await session.list(path))
        if (!LITTER.test(child.name))
          parts.push(entryXml([...path, child.name], child))
      const prefix = litterKey(path)
      for (const [key, item] of litterOf(user)) {
        const at = key.lastIndexOf("/")
        if ((at < 0 ? "" : key.slice(0, at)) !== prefix) continue
        const name = key.slice(at + 1)
        parts.push(entryXml([...path, name], litterEntry(name, item)))
      }
    }
    sendXml(res, 207, multistatus(parts))
  }

  async function get(
    req: IncomingMessage,
    res: ServerResponse,
    session: DavSession,
    user: string,
    path: string[]
  ) {
    let entry: DavEntry | null
    let data: Buffer | null = null
    if (isLitter(path)) {
      const item = litterOf(user).get(litterKey(path))
      if (!item) return send(res, 404)
      entry = litterEntry(path.at(-1)!, item)
      data = item.data
    } else entry = await session.stat(path)
    if (!entry) return send(res, 404)
    if (entry.kind === "folder")
      return send(res, 200, "WinLab Cloud: mount this address as a drive.\n")
    const etag = `"${entry.etag}"`
    const ifRange = req.headers["if-range"]
    const range =
      ifRange && ifRange !== etag
        ? null
        : parseRange(req.headers.range, entry.size)
    if (range === "bad") {
      res.setHeader("content-range", `bytes */${entry.size}`)
      return send(res, 416)
    }
    res.writeHead(range ? 206 : 200, {
      "content-type": "application/octet-stream",
      "content-length": range ? range.end - range.start + 1 : entry.size,
      ...(range && {
        "content-range": `bytes ${range.start}-${range.end}/${entry.size}`,
      }),
      "accept-ranges": "bytes",
      etag,
      "last-modified": httpDate(entry.modified),
      "cache-control": "private, no-store",
    })
    if (req.method === "HEAD" || entry.size === 0) return void res.end()
    const stream = data
      ? Readable.from([
          range ? data.subarray(range.start, range.end + 1) : data,
        ])
      : await session.read(path, range ?? undefined)
    await pipeline(stream, res)
  }

  /** The size a PUT promises: Content-Length, or Finder's own header when
   * it sends the body in chunks. */
  function putSize(req: IncomingMessage) {
    const value =
      req.headers["x-expected-entity-length"] ??
      (req.headers["transfer-encoding"]
        ? undefined
        : req.headers["content-length"])
    const text = Array.isArray(value) ? value[0] : value
    if (text === undefined) {
      // A body of unknown length: refuse rather than guess the quota.
      if (req.headers["transfer-encoding"]) throw new DavError(411)
      return 0
    }
    if (!/^\d+$/.test(text)) throw new DavError(400, "Bad length\n")
    return Number(text)
  }

  async function put(
    req: IncomingMessage,
    res: ServerResponse,
    session: DavSession,
    user: string,
    path: string[]
  ) {
    if (!path.length) throw new DavError(405)
    const size = putSize(req)
    if (isLitter(path)) {
      const mine = litterOf(user)
      const key = litterKey(path)
      const existed = mine.has(key)
      if (size > LITTER_MAX) {
        // Too large to keep: taken and let go.
        await finished(req.resume())
        mine.delete(key)
      } else {
        const data = await drain(req, LITTER_MAX)
        if (mine.size >= LITTER_PER_MEMBER && !existed)
          mine.delete(mine.keys().next().value!)
        mine.set(key, { data, modified: new Date(now()) })
      }
      return send(res, existed ? 204 : 201)
    }
    const { created } = await session.write(path, size, req)
    send(res, created ? 201 : 204)
  }

  function lockXml(lock: Lock, depth: string) {
    return `<?xml version="1.0" encoding="utf-8"?>\n<D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>${depth}</D:depth>${lock.owner}<D:timeout>Second-${LOCK_SECONDS}</D:timeout><D:locktoken><D:href>${lock.token}</D:href></D:locktoken><D:lockroot><D:href>${xmlEscape(lock.path)}</D:href></D:lockroot></D:activelock></D:lockdiscovery></D:prop>`
  }

  async function lock(
    req: IncomingMessage,
    res: ServerResponse,
    session: DavSession,
    user: string,
    path: string[]
  ) {
    const body = (await drain(req, 64 * 1024)).toString("utf8")
    for (const [token, held] of locks)
      if (held.expires < now()) locks.delete(token)
    const depth = req.headers.depth === "0" ? "0" : "infinity"
    // A refresh names its lock in If and has no body.
    const named = /<(opaquelocktoken:[^>]+)>/.exec(
      String(req.headers.if ?? "")
    )?.[1]
    if (!body.trim() && named) {
      const held = locks.get(named)
      if (!held) return send(res, 412)
      held.expires = now() + LOCK_SECONDS * 1000
      return sendXml(res, 200, lockXml(held, depth))
    }
    let created = false
    if (path.length && !isLitter(path) && !(await session.stat(path))) {
      // Locking a name that is free makes an empty file (RFC 4918 7.3).
      await session.write(path, 0, Readable.from([]))
      created = true
    }
    if (isLitter(path) && !litterOf(user).has(litterKey(path))) {
      litterOf(user).set(litterKey(path), {
        data: Buffer.alloc(0),
        modified: new Date(now()),
      })
      created = true
    }
    const owner = /<(?:\w+:)?owner[^>]*>[\s\S]*?<\/(?:\w+:)?owner>/.exec(body)
    const held: Lock = {
      token: `opaquelocktoken:${randomUUID()}`,
      path: hrefOf(path, false),
      // Given back as the client sent it, minus anything but text and hrefs.
      owner: owner
        ? `<D:owner>${xmlEscape(owner[0].replace(/<[^>]*>/g, "").trim())}</D:owner>`
        : "",
      expires: now() + LOCK_SECONDS * 1000,
    }
    locks.set(held.token, held)
    if (locks.size > 10_000) locks.delete(locks.keys().next().value!)
    res.setHeader("lock-token", `<${held.token}>`)
    sendXml(res, created ? 201 : 200, lockXml(held, depth))
  }

  async function proppatch(
    req: IncomingMessage,
    res: ServerResponse,
    session: DavSession,
    user: string,
    path: string[]
  ) {
    const body = (await drain(req, 256 * 1024)).toString("utf8")
    const exists = isLitter(path)
      ? litterOf(user).has(litterKey(path))
      : !!(await session.stat(path))
    if (!exists) return send(res, 404)
    // Times and attributes are not kept; every one is said to be set, as
    // Explorer stops a copy when one is refused.
    const spaces = new Map<string, string>()
    for (const m of body.matchAll(/xmlns(?::([\w.-]+))?\s*=\s*"([^"]*)"/g))
      spaces.set(m[1] ?? "", m[2])
    // Each property element: one with no element inside it.
    const props = [
      ...body.matchAll(
        /<(?:([\w.-]+):)?([\w.-]+)(?:\s[^>]*?)?(?:\/>|>[^<]*<\/(?:[\w.-]+:)?\2\s*>)/g
      ),
    ]
      .map((m) => ({ space: spaces.get(m[1] ?? "") ?? "", name: m[2] }))
      .filter(
        (p) =>
          !(p.space === "DAV:" && ["set", "remove", "prop"].includes(p.name))
      )
      .map((p) => `<${p.name} xmlns="${xmlEscape(p.space)}"/>`)
      .join("")
    sendXml(
      res,
      207,
      multistatus([
        `<D:response><D:href>${hrefOf(path, false)}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
      ])
    )
  }

  async function moveOrCopy(
    req: IncomingMessage,
    res: ServerResponse,
    session: DavSession,
    user: string,
    path: string[]
  ) {
    await drain(req)
    const to = destination(req)
    if (!path.length || !to.length) throw new DavError(403)
    const overwrite = String(req.headers.overwrite ?? "T").toUpperCase() !== "F"
    if (isLitter(path) || isLitter(to)) {
      const mine = litterOf(user)
      const item = mine.get(litterKey(path))
      if (isLitter(path) && isLitter(to)) {
        if (!item) return send(res, 404)
        const existed = mine.has(litterKey(to))
        if (existed && !overwrite) return send(res, 412)
        mine.set(litterKey(to), item)
        if (req.method === "MOVE") mine.delete(litterKey(path))
        return send(res, existed ? 204 : 201)
      }
      // Between litter and a real name: a temporary file becoming a real
      // one is stored now; the other way it is dropped.
      if (isLitter(path)) {
        if (!item) return send(res, 404)
        const before = await session.stat(to)
        if (before && !overwrite) return send(res, 412)
        await session.write(to, item.data.length, Readable.from([item.data]))
        if (req.method === "MOVE") mine.delete(litterKey(path))
        return send(res, before ? 204 : 201)
      }
      if (req.method === "MOVE") await session.remove(path)
      return send(res, 201)
    }
    const same =
      to.length === path.length && to.every((n, i) => sameName(n, path[i]))
    if (same && to.every((n, i) => n === path[i])) throw new DavError(403)
    const { created } =
      req.method === "MOVE"
        ? await session.move(path, to, overwrite)
        : await session.copy(path, to, overwrite)
    send(res, created ? 201 : 204)
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const method = req.method ?? ""
    res.setHeader("dav", "1, 2")
    res.setHeader("ms-author-via", "DAV")
    if (method === "OPTIONS") {
      res.setHeader(
        "allow",
        "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK, UNLOCK"
      )
      return send(res, 200)
    }
    const path = parsePath((req.url ?? "/").split("?")[0])
    if (!path) return send(res, 400, "Bad path\n")

    const ip = ipOf(req)
    const given = basicAuth(req.headers.authorization)
    const userKey = `u:${(given?.user ?? "").toLowerCase()}`
    if (
      recentFails(`ip:${ip}`).length >= FAILS ||
      (given && recentFails(userKey).length >= FAILS)
    ) {
      req.resume()
      return send(res, 429, "Too many failed sign-ins, wait 15 minutes\n", {
        "retry-after": String(FAIL_WINDOW / 1000),
      })
    }
    const challenge = () => {
      req.resume()
      send(res, 401, "Sign in with your drive password\n", {
        "www-authenticate": 'Basic realm="WinLab Cloud", charset="UTF-8"',
      })
    }
    if (!given) return challenge()
    let session: DavSession | null
    try {
      session = await config.backend.signIn(given.user, given.password)
    } catch (error) {
      if (!(error instanceof DavError)) throw error
      req.resume()
      return send(res, error.status, error.message)
    }
    if (!session) {
      fail(`ip:${ip}`)
      fail(userKey)
      log("dav_sign_in_failed", { ip })
      return challenge()
    }
    const user = given.user.toLowerCase()

    try {
      switch (method) {
        case "PROPFIND":
          return await propfind(req, res, session, user, path)
        case "GET":
        case "HEAD":
          return await get(req, res, session, user, path)
        case "PUT":
          return await put(req, res, session, user, path)
        case "MKCOL": {
          if ((await drain(req)).length) throw new DavError(415)
          if (isLitter(path)) throw new DavError(403)
          await session.mkcol(path)
          return send(res, 201)
        }
        case "DELETE": {
          await drain(req)
          if (isLitter(path)) {
            litterOf(user).delete(litterKey(path))
            return send(res, 204)
          }
          await session.remove(path)
          return send(res, 204)
        }
        case "MOVE":
        case "COPY":
          return await moveOrCopy(req, res, session, user, path)
        case "LOCK":
          return await lock(req, res, session, user, path)
        case "UNLOCK": {
          await drain(req)
          const token = /<([^>]+)>/.exec(String(req.headers["lock-token"]))?.[1]
          if (token) locks.delete(token)
          return send(res, 204)
        }
        case "PROPPATCH":
          return await proppatch(req, res, session, user, path)
        default:
          req.resume()
          return send(res, 405)
      }
    } catch (error) {
      if (error instanceof DavError) {
        if (res.headersSent) return void res.destroy()
        if (req.readableEnded) return send(res, error.status, error.message)
        // A body is still coming (a file over the size limit or the quota):
        // answer and close rather than read gigabytes nobody keeps. A proxy
        // in front passes an answer on only once the body has gone, so
        // waiting for it would hold the client's error until the end.
        send(res, error.status, error.message, { connection: "close" })
        res.once("finish", () => req.destroy())
        return
      }
      throw error
    }
  }

  return { handle }
}
