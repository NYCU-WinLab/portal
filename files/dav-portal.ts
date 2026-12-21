import { createHash, randomUUID } from "node:crypto"
import type { Readable } from "node:stream"

import {
  type DavBackend,
  type DavEntry,
  DavError,
  type DavSession,
} from "./dav"
import type { Receipt, Storage } from "./storage"
import { type Keys, signTicket } from "./ticket"
import type { UploadStore } from "./upload-store"

// The drive's backend in production: every question goes to Portal (its
// /api/cloud/drive), which knows names, folders and permissions; the bytes
// stay here, in the storage, under the ids Portal makes.

type Wire = Omit<DavEntry, "modified" | "created"> & {
  modified: string
  created: string
}
const entry = (wire: Wire): DavEntry => ({
  ...wire,
  modified: new Date(wire.modified),
  created: new Date(wire.created),
})

export type PortalDriveConfig = {
  /** Portal's /api/cloud/drive, reached from this machine. */
  url: string
  keys: Keys
  storage: Storage
  store: UploadStore
  /** Tells Portal an upload is complete; its answer, null for none. */
  deliver: (receipt: Receipt) => Promise<string | null>
  log: (event: string, fields?: Record<string, unknown>) => void
}

export class PortalDrive implements DavBackend {
  constructor(private config: PortalDriveConfig) {}

  /** One question to Portal, as the member these credentials name. */
  private async ask<T>(
    credentials: { user: string; password: string },
    question: Record<string, unknown>
  ): Promise<T> {
    const body = Buffer.from(JSON.stringify({ ...credentials, ...question }))
    const ticket = await signTicket(this.config.keys, {
      op: "drive",
      id: randomUUID().replaceAll("-", ""),
      size: body.length,
      sha256: createHash("sha256").update(body).digest("hex"),
    })
    const response = await fetch(this.config.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ticket}`,
        "content-type": "application/json",
      },
      body,
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null)
    if (!response) throw new DavError(503, "Portal is away\n")
    const answer = (await response.json().catch(() => null)) as
      (T & { error?: string }) | null
    if (response.ok && answer) return answer
    // Portal's own refusals carry an error; anything else is Portal, or the
    // way to it, failing.
    if (
      !answer?.error ||
      answer.error === "ticket" ||
      answer.error === "failed" ||
      [500, 502, 503, 504].includes(response.status)
    ) {
      this.config.log("drive_portal_failed", { status: response.status })
      throw new DavError(503, "Portal is away\n")
    }
    throw new DavError(
      response.status,
      answer?.error ? `${answer.error}\n` : ""
    )
  }

  async signIn(user: string, password: string) {
    const credentials = { user, password }
    try {
      await this.ask(credentials, { op: "whoami" })
    } catch (error) {
      if (error instanceof DavError && error.status === 401) return null
      throw error
    }
    return this.session(credentials)
  }

  private session(credentials: { user: string; password: string }) {
    const ask = <T>(question: Record<string, unknown>) =>
      this.ask<T>(credentials, question)
    const { storage, store } = this.config

    const stat = async (path: string[]) => {
      const { entry: found } = await ask<{ entry: Wire | null }>({
        op: "stat",
        path,
      })
      return found ? entry(found) : null
    }

    const write = async (path: string[], size: number, body: Readable) => {
      const { id, existed } = await ask<{ id: string; existed: boolean }>({
        op: "begin",
        path,
        size,
      })
      let receipt: Receipt | null = null
      try {
        const made = await storage.create(id, size)
        if (made === "full") throw new DavError(507)
        if (made !== "created") throw new Error(`Upload ${made}`)
        receipt = await store.writeAll(body, id)
        if (!receipt) throw new DavError(400, "The body is short\n")
      } finally {
        // Anything short of complete gives its space back now.
        if (!receipt)
          await ask({ op: "cancel", id }).catch((error) =>
            this.config.log("drive_cancel_failed", { error: String(error) })
          )
      }
      const state = await this.config.deliver(receipt)
      if (state !== "stored") throw new DavError(503, "Not saved yet\n")
      return { created: !existed }
    }

    const session: DavSession = {
      stat,
      list: async (path) =>
        (await ask<{ entries: Wire[] }>({ op: "list", path })).entries.map(
          entry
        ),
      quota: () => ask<{ used: number; available: number }>({ op: "quota" }),
      read: async (path, range) => {
        const { object_id } = await ask<{ object_id: string }>({
          op: "read",
          path,
        })
        return storage.read(object_id, range)
      },
      write,
      mkcol: async (path) => {
        await ask({ op: "mkcol", path })
      },
      remove: async (path) => {
        await ask({ op: "remove", path })
      },
      move: (path, to, overwrite) =>
        ask<{ created: boolean }>({ op: "move", path, to, overwrite }),
      copy: async (from, to, overwrite) => {
        const source = await stat(from)
        if (!source) throw new DavError(404)
        const before = await stat(to)
        if (before && !overwrite) throw new DavError(412)
        await copyTree(from, to, source, !!before)
        return { created: !before }
      },
    }

    /** Copies a file, or a folder with everything in it, byte by byte. */
    const copyTree = async (
      from: string[],
      to: string[],
      source: DavEntry,
      replace: boolean
    ): Promise<void> => {
      if (source.kind === "file") {
        await write(to, source.size, await session.read(from))
        return
      }
      if (replace) await session.remove(to)
      await session.mkcol(to)
      for (const child of await session.list(from))
        await copyTree([...from, child.name], [...to, child.name], child, false)
    }

    return session
  }
}
