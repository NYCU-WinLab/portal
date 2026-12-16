import { constants } from "node:fs"
import {
  type FileHandle,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Readable } from "node:stream"

import { OBJECT_ID } from "./ticket"

/** A partial upload, as it is on disk. */
export type Partial = { size: number; createdAt: string; synced: number }
export type Receipt = { id: string; size: number; sha256: string }

/** Where the bytes live. The service reaches storage only through this, so
 * tests use a temp directory and production the NFS mount. */
export interface Storage {
  /** Starts an upload and holds its space. */
  create(id: string, size: number): Promise<"created" | "taken" | "full">
  partial(id: string): Promise<(Partial & { offset: number }) | null>
  /** The partial file, open for reading and writing. */
  openPartial(id: string): Promise<FileHandle>
  /** Remembers that the first `synced` bytes are safe on disk. */
  setSynced(id: string, synced: number): Promise<void>
  /** Notes the receipt, then moves the complete file into place. */
  finish(receipt: Receipt): Promise<void>
  /** Receipts Portal has not taken yet, each with its object in place. */
  receipts(): Promise<Receipt[]>
  dropReceipt(id: string): Promise<void>
  /** The size of a finished object, or null. */
  size(id: string): Promise<number | null>
  read(id: string, range?: { start: number; end: number }): Promise<Readable>
  /** Removes everything kept under the id. Safe to repeat. */
  remove(id: string): Promise<void>
}

const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException)?.code === "ENOENT"

const orNull = <T>(work: Promise<T>) =>
  work.catch((error: unknown) => {
    if (missing(error)) return null
    throw error
  })

async function syncDir(dir: string) {
  const handle = await open(dir, constants.O_RDONLY)
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/**
 * Storage in one directory, local or NFS:
 *   objects/<2 hex>/<id>   finished files
 *   incoming/<id>          partial files, with <id>.json beside each
 *   receipts/<id>.json     finished files Portal has not heard about
 * All three are on one mount, so moving a file into place is one rename.
 */
export class DirectoryStorage implements Storage {
  /** Bytes held: finished files, and the full size of each upload. */
  private used = 0

  constructor(
    private root: string,
    private maxBytes = Infinity
  ) {}

  /** Every path is built here from an id of 32 hex characters. */
  private at(kind: "objects" | "incoming" | "receipts", id: string) {
    if (!OBJECT_ID.test(id)) throw new Error("bad object id")
    if (kind === "objects") return join(this.root, kind, id.slice(0, 2), id)
    return join(this.root, kind, kind === "receipts" ? `${id}.json` : id)
  }

  private info = (id: string) => `${this.at("incoming", id)}.json`

  async prepare() {
    for (const dir of ["objects", "incoming", "receipts"])
      await mkdir(join(this.root, dir), { recursive: true })
    this.used = await this.measure()
  }

  /** Adds up what is there, once, when the service starts. */
  private async measure() {
    let total = 0
    const objects = join(this.root, "objects")
    for (const shard of await readdir(objects)) {
      const ids = (await readdir(join(objects, shard))).filter((n) =>
        OBJECT_ID.test(n)
      )
      for (let i = 0; i < ids.length; i += 32)
        for (const size of await Promise.all(
          ids.slice(i, i + 32).map((id) => this.size(id))
        ))
          total += size ?? 0
    }
    for (const name of await readdir(join(this.root, "incoming")))
      if (OBJECT_ID.test(name)) total += (await this.partial(name))?.size ?? 0
    return total
  }

  /** Written aside, synced, then renamed: never half a file. */
  private async writeJson(path: string, value: unknown) {
    const aside = `${path}.tmp`
    const handle = await open(aside, "w")
    try {
      await handle.writeFile(JSON.stringify(value))
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(aside, path)
  }

  async create(id: string, size: number) {
    // Counted before the first await, so two at once cannot both fit.
    if (this.used + size > this.maxBytes) return "full"
    this.used += size
    let created = false
    try {
      if ((await this.size(id)) !== null) return "taken"
      const handle = await open(this.at("incoming", id), "wx").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "EEXIST") return null
          throw error
        }
      )
      if (!handle) return "taken"
      await handle.close()
      const info: Partial = {
        size,
        createdAt: new Date().toISOString(),
        synced: 0,
      }
      await this.writeJson(this.info(id), info)
      created = true
      return "created"
    } finally {
      if (!created) this.used -= size
    }
  }

  async partial(id: string) {
    const [info, file] = await Promise.all([
      orNull(readFile(this.info(id), "utf8")),
      orNull(stat(this.at("incoming", id))),
    ])
    if (!info || !file) return null
    return { ...(JSON.parse(info) as Partial), offset: file.size }
  }

  openPartial(id: string) {
    return open(this.at("incoming", id), "r+")
  }

  async setSynced(id: string, synced: number) {
    const info = await orNull(readFile(this.info(id), "utf8"))
    if (info)
      await this.writeJson(this.info(id), {
        ...(JSON.parse(info) as Partial),
        synced,
      })
  }

  async finish(receipt: Receipt) {
    // The receipt first: a crash right after it is repaired by receipts().
    await this.writeJson(this.at("receipts", receipt.id), receipt)
    await syncDir(join(this.root, "receipts"))
    await this.place(receipt.id)
  }

  private async place(id: string) {
    const to = this.at("objects", id)
    await mkdir(dirname(to), { recursive: true })
    await rename(this.at("incoming", id), to)
    await syncDir(dirname(to))
    await rm(this.info(id), { force: true })
  }

  async receipts() {
    const found: Receipt[] = []
    for (const name of await readdir(join(this.root, "receipts"))) {
      const id = name.replace(/\.json$/, "")
      if (name === id || !OBJECT_ID.test(id)) continue
      const text = await orNull(readFile(this.at("receipts", id), "utf8"))
      if (!text) continue
      const receipt = JSON.parse(text) as Receipt
      if ((await this.size(id)) === null) {
        // Stopped between the receipt and the rename. Without the partial
        // file the upload was removed meanwhile: nothing to report.
        const partial = await orNull(stat(this.at("incoming", id)))
        if (partial?.size !== receipt.size) {
          await this.dropReceipt(id)
          continue
        }
        await this.place(id)
      }
      found.push(receipt)
    }
    return found
  }

  async dropReceipt(id: string) {
    await rm(this.at("receipts", id), { force: true })
  }

  async size(id: string) {
    return (await orNull(stat(this.at("objects", id))))?.size ?? null
  }

  async read(id: string, range?: { start: number; end: number }) {
    const handle = await open(this.at("objects", id), "r")
    return handle.createReadStream(range)
  }

  async remove(id: string) {
    await this.dropReceipt(id)
    const held = (await this.partial(id))?.size ?? 0
    const size = (await this.size(id)) ?? 0
    // Only the call that takes the file away gives its space back.
    if (await this.unlink(this.at("incoming", id))) this.used -= held
    if (await this.unlink(this.at("objects", id))) this.used -= size
    await rm(this.info(id), { force: true })
  }

  private unlink = async (path: string) =>
    (await orNull(rm(path).then(() => true))) ?? false
}
