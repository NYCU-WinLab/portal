import { createHash, type Hash } from "node:crypto"
import type { Readable } from "node:stream"

import { DataStore, ERRORS, Upload } from "@tus/server"

import type { Receipt, Storage } from "./storage"

/** Bytes between two syncs. After a restart an upload continues from the
 * last one, so this is also the most a client sends twice. */
const SYNC_EVERY = 64 * 1024 * 1024

/** The running hash of an upload, and how many bytes it has seen. */
type Progress = { hash: Hash; offset: number }

/**
 * tus on our storage. Each chunk is written, then hashed, so the hash and
 * the file agree wherever a connection drops. The hash lives in memory: the
 * first request after a restart drops what was never synced (a crash may
 * have left holes there) and hashes the rest again.
 */
export class UploadStore extends DataStore {
  private progress = new Map<string, Progress>()
  /** Who waits for an upload's receipt (writeAll). */
  private waiting = new Map<string, (receipt: Receipt) => void>()

  constructor(
    private storage: Storage,
    private finished: () => void
  ) {
    super()
    this.extensions = ["creation", "creation-with-upload"]
  }

  async create(upload: Upload) {
    const answer = await this.storage.create(upload.id, upload.size!)
    if (answer === "taken")
      throw { status_code: 409, body: "This upload exists already\n" }
    if (answer === "full") throw { status_code: 507, body: "Storage is full\n" }
    this.progress.set(upload.id, { hash: createHash("sha256"), offset: 0 })
    return upload
  }

  async getUpload(id: string) {
    // Finished, but the answer may have been lost on the way: the client
    // asks for the offset and learns that everything arrived.
    const done = await this.storage.size(id)
    if (done !== null) return new Upload({ id, size: done, offset: done })
    const partial = await this.storage.partial(id)
    if (!partial) throw ERRORS.FILE_NOT_FOUND
    const offset = this.progress.get(id)?.offset ?? partial.synced
    return new Upload({
      id,
      size: partial.size,
      offset: Math.min(offset, partial.offset),
      creation_date: partial.createdAt,
    })
  }

  async write(stream: Readable, id: string, offset: number) {
    const partial = await this.storage.partial(id)
    if (!partial) {
      // A finished upload sent again at its end has nothing left to write.
      if ((await this.storage.size(id)) === offset) return offset
      throw ERRORS.FILE_NOT_FOUND
    }
    const file = await this.storage.openPartial(id)
    try {
      let progress = this.progress.get(id)
      if (progress?.offset !== offset) {
        await file.truncate(offset)
        progress = { hash: createHash("sha256"), offset: 0 }
        if (offset > 0)
          for await (const chunk of file.createReadStream({
            start: 0,
            end: offset - 1,
            autoClose: false,
          })) {
            progress.hash.update(chunk as Buffer)
            progress.offset += (chunk as Buffer).length
          }
        if (progress.offset !== offset) throw ERRORS.FILE_WRITE_ERROR
        this.progress.set(id, progress)
      }

      let synced = offset
      // Whose failure an error is: the storage's while this is set.
      let storing = false
      try {
        for await (const chunk of stream) {
          const bytes = chunk as Buffer
          if (progress.offset + bytes.length > partial.size)
            throw ERRORS.ERR_SIZE_EXCEEDED
          storing = true
          let done = 0
          while (done < bytes.length) {
            const { bytesWritten } = await file.write(
              bytes,
              done,
              bytes.length - done,
              progress.offset + done
            )
            done += bytesWritten
          }
          progress.hash.update(bytes)
          progress.offset += bytes.length
          if (progress.offset - synced >= SYNC_EVERY) {
            await file.datasync()
            synced = progress.offset
            await this.storage.setSynced(id, synced)
          }
          storing = false
        }
      } catch (error) {
        // The storage failed, not the client: part of a chunk may be there,
        // or bytes written earlier may be lost. Forget the hash, so the next
        // request starts from what was last synced.
        if (storing) this.progress.delete(id)
        throw error
      } finally {
        if (this.progress.has(id) && progress.offset > synced)
          try {
            await file.sync()
            await this.storage.setSynced(id, progress.offset)
          } catch (error) {
            // A network mount reports a lost write here, and only once.
            this.progress.delete(id)
            throw error
          }
      }

      if (progress.offset === partial.size) {
        // Removed while its last bytes came in: there is nothing to finish.
        if (!this.progress.has(id)) throw ERRORS.FILE_NOT_FOUND
        const receipt = {
          id,
          size: partial.size,
          sha256: progress.hash.digest("hex"),
        }
        await this.storage.finish(receipt)
        this.progress.delete(id)
        this.waiting.get(id)?.(receipt)
        this.finished()
      }
      return progress.offset
    } finally {
      await file.close()
    }
  }

  /** Writes a whole upload, created already, in one go: its receipt, or
   * null when the body ended before its size. */
  async writeAll(stream: Readable, id: string) {
    let receipt: Receipt | null = null
    this.waiting.set(id, (r) => (receipt = r))
    try {
      await this.write(stream, id, 0)
    } finally {
      this.waiting.delete(id)
    }
    return receipt as Receipt | null
  }

  async remove(id: string) {
    this.progress.delete(id)
    await this.storage.remove(id)
  }
}
