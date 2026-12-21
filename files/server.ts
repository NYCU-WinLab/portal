import { createHash } from "node:crypto"
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import { pipeline } from "node:stream/promises"

import { Server as TusServer } from "@tus/server"

import { createDav } from "./dav"
import { PortalDrive } from "./dav-portal"
import { checkHop } from "./hop"
import { isTrouble, Mount } from "./mount"
import { Receipts } from "./receipts"
import { isFull, type Storage } from "./storage"
import { type Keys, OBJECT_ID, readTicket } from "./ticket"
import { UploadStore } from "./upload-store"

export type Config = {
  storage: Storage
  keys: Keys
  /** This service's public address, with no slash at the end. */
  url: string
  /** Portal's public origin: the only page that may call from a browser. */
  portalOrigin: string
  /** Where receipts go, reached from this machine. */
  receiptsUrl: string
  /** Portal's /api/cloud/drive, reached from this machine; the network
   * drive (WebDAV at this service's root) is off without it. */
  driveUrl?: string | null
  receiptEvery?: number
  /** How often the storage is checked, and how long it may take. */
  checkEvery?: number
  /** How long a check may go unanswered before open transfers are cut. */
  cutAfter?: number
  /** The host's hop check result (files/hop.ts), or null when the storage
   * is not on the network. */
  hopFile: string | null
  log?: (event: string, fields?: Record<string, unknown>) => void
}

/** The client's address: the last one the proxy in front added, since a
 * client can write any earlier ones itself. */
const clientIp = (req: IncomingMessage) => {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  return forwarded.at(-1) ?? req.socket.remoteAddress ?? ""
}

const bearer = (value: string | null | undefined) =>
  /^Bearer ([\w.-]+)$/.exec(value ?? "")?.[1] ?? null

/** attachment, with the name in both forms browsers read. */
function disposition(name: string) {
  const plain = name.replace(/[^\x20-\x7e]|["\\%]/g, "_")
  const full = encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${plain}"; filename*=UTF-8''${full}`
}

/** One range of a file, null for the whole file, or "bad". */
export function parseRange(header: string | undefined, size: number) {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  // Several ranges or another unit: the whole file is a valid answer.
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]))
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start > end || start >= size) return "bad" as const
  return { start, end }
}

/**
 * The file service: it moves bytes between members and storage, and does
 * only what a ticket from Portal says. One process: the upload locks are in
 * its memory.
 */
export function createFileService(config: Config) {
  const { storage, keys } = config
  const log =
    config.log ??
    ((event, fields) => console.log(JSON.stringify({ event, ...fields })))
  const receipts = new Receipts(
    storage,
    keys,
    config.receiptsUrl,
    log,
    () => mount.ready,
    config.receiptEvery
  )
  const store = new UploadStore(storage, receipts.send)
  const dav = config.driveUrl
    ? createDav({
        backend: new PortalDrive({
          url: config.driveUrl,
          keys,
          storage,
          store,
          deliver: receipts.deliver,
          log,
        }),
        ip: clientIp,
        log,
      })
    : null
  const mount: Mount = new Mount(
    {
      check: async () => {
        if (config.hopFile) await checkHop(config.hopFile)
        await storage.check()
      },
      up: () => storage.prepare(),
      back: receipts.send,
      // What waits on a storage that is gone would wait for ever. An upload
      // continues where it was, a download starts again.
      down: () => server.closeAllConnections(),
      log,
    },
    config.checkEvery,
    config.checkEvery,
    config.cutAfter
  )

  const tus = new TusServer({
    path: "/uploads",
    datastore: store,
    allowedOrigins: [config.portalOrigin],
    allowedHeaders: ["Authorization"],
    generateUrl: (_req, { id }) => `${config.url}/uploads/${id}`,
    getFileIdFromRequest: (_req, last) =>
      last && OBJECT_ID.test(last) ? last : undefined,
    // Portal chose the id and the size; the client repeats the size.
    namingFunction: async (req) => {
      const ticket = await readTicket(
        keys,
        bearer(req.headers.get("authorization")),
        "upload"
      )
      if (!ticket) throw { status_code: 401, body: "Ticket refused\n" }
      if (req.headers.get("upload-length") !== String(ticket.size))
        throw { status_code: 400, body: "Upload-Length differs\n" }
      return ticket.id
    },
    onResponseError: (_req, error) => {
      if ("status_code" in error) return undefined
      log("upload_failed", { error: String(error) })
      if (isFull(error)) return { status_code: 507, body: "Storage is full\n" }
      if (!isTrouble(error))
        return { status_code: 500, body: "Upload failed\n" }
      void mount.look()
      return { status_code: 503, body: "Storage is away\n" }
    },
  })

  const end = (res: ServerResponse, status: number, body = "") => {
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" })
    res.end(body)
  }

  async function uploads(
    req: IncomingMessage,
    res: ServerResponse,
    id: string | undefined
  ) {
    // tus lets this header replace the method, past the checks below.
    if (req.headers["x-http-method-override"])
      return end(res, 400, "Method override is off\n")
    const allowed = id ? ["OPTIONS", "HEAD", "PATCH"] : ["OPTIONS", "POST"]
    if (!allowed.includes(req.method!)) return end(res, 405)
    if (req.method !== "OPTIONS") {
      const ticket = await readTicket(
        keys,
        bearer(req.headers.authorization),
        "upload"
      )
      if (!ticket || (id && ticket.id !== id)) {
        // The page must be able to read this answer to renew its ticket.
        if (req.headers.origin === config.portalOrigin)
          res.setHeader("access-control-allow-origin", config.portalOrigin)
        return end(res, 401, "Ticket refused\n")
      }
    }
    await tus.handle(req, res)
  }

  async function download(
    req: IncomingMessage,
    res: ServerResponse,
    id: string,
    token: string | null
  ) {
    const ticket = await readTicket(keys, token, "download")
    if (ticket?.id !== id) return end(res, 401, "Ticket refused\n")
    const size = await storage.size(id)
    if (size === null) return end(res, 404, "Not found\n")
    // An object never changes, so its id is its version. A range asked for
    // against another version gets the whole file.
    const etag = `"${id}"`
    const ifRange = req.headers["if-range"]
    const range =
      ifRange && ifRange !== etag ? null : parseRange(req.headers.range, size)
    if (range === "bad") {
      res.setHeader("content-range", `bytes */${size}`)
      return end(res, 416)
    }
    res.writeHead(range ? 206 : 200, {
      // Never the type a member claims, and never shown in the browser.
      "content-type": "application/octet-stream",
      "content-disposition": disposition(ticket.name),
      "content-length": range ? range.end - range.start + 1 : size,
      ...(range && {
        "content-range": `bytes ${range.start}-${range.end}/${size}`,
      }),
      "accept-ranges": "bytes",
      etag,
      "cache-control": "private, no-store",
    })
    if (req.method === "HEAD" || size === 0) return void res.end()
    await pipeline(await storage.read(id, range ?? undefined), res)
  }

  /** Portal's list of every file, taken only as the ticket describes it. */
  async function manifest(req: IncomingMessage, res: ServerResponse) {
    const ticket = await readTicket(
      keys,
      bearer(req.headers.authorization),
      "manifest"
    )
    if (!ticket) return end(res, 401, "Ticket refused\n")
    const parts: Buffer[] = []
    let size = 0
    for await (const part of req as AsyncIterable<Buffer>) {
      size += part.length
      if (size > ticket.size) break
      parts.push(part)
    }
    const text = Buffer.concat(parts)
    const sha256 = createHash("sha256").update(text).digest("hex")
    if (size !== ticket.size || sha256 !== ticket.sha256)
      return end(res, 400, "Not what the ticket says\n")
    await storage.keepManifest(new Date().toISOString().slice(0, 10), text)
    res.writeHead(204).end()
  }

  const server = createServer(async (req, res) => {
    res.setHeader("x-content-type-options", "nosniff")
    // A ticket in the address never reaches another site.
    res.setHeader("referrer-policy", "same-origin")
    res.setHeader(
      "content-security-policy",
      "sandbox; default-src 'none'; frame-ancestors 'none'"
    )
    // Matched as it was sent, never decoded: an id has no character that
    // needs escaping, so anything escaped is not one.
    const [path, query = ""] = (req.url ?? "").split("?", 2)
    const [, kind, id] =
      /^\/(healthz|uploads|objects|manifest)(?:\/([0-9a-f]{32}))?$/.exec(
        path
      ) ?? []
    try {
      if (!mount.ready && req.method !== "OPTIONS") {
        // The page must be able to read this answer to wait and go on.
        if (req.headers.origin === config.portalOrigin)
          res.setHeader("access-control-allow-origin", config.portalOrigin)
        res.setHeader("retry-after", "5")
        return end(res, 503, "Storage is away\n")
      }
      if (kind === "healthz" && !id) return end(res, 200, "ok\n")
      if (kind === "uploads") return await uploads(req, res, id)
      if (kind === "manifest" && !id)
        return req.method === "PUT" ? await manifest(req, res) : end(res, 405)
      if (kind === "objects" && id) {
        if (req.method === "GET" || req.method === "HEAD")
          return await download(
            req,
            res,
            id,
            new URLSearchParams(query).get("ticket")
          )
        if (req.method === "DELETE") {
          const token = bearer(req.headers.authorization)
          if ((await readTicket(keys, token, "delete"))?.id !== id)
            return end(res, 401, "Ticket refused\n")
          await store.remove(id)
          return void res.writeHead(204).end()
        }
        return end(res, 405)
      }
      if (!kind && dav) return await dav.handle(req, res)
      return end(res, 404, "Not found\n")
    } catch (error) {
      // A reader that went away is not a failure.
      const code = (error as { code?: string }).code
      if (code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET") return
      // The path only: the query may hold a ticket.
      log("request_failed", { method: req.method, path, error: String(error) })
      const trouble = isTrouble(error)
      if (trouble) void mount.look()
      if (res.headersSent) res.destroy()
      else end(res, trouble ? 503 : 500, "Failed\n")
    }
  })
  // Node ends a request after 5 minutes by default; a large upload is longer.
  server.requestTimeout = 0

  return {
    server,
    start() {
      mount.start()
      receipts.start()
    },
    stop() {
      mount.stop()
      receipts.stop()
    },
  }
}
