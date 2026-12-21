/** What the system says when the mount, not the file, is the problem. */
const TROUBLE = new Set([
  "ESTALE",
  "EIO",
  "ETIMEDOUT",
  "ENODEV",
  "ENXIO",
  "ENOTCONN",
  "EHOSTDOWN",
  "EHOSTUNREACH",
  "EROFS",
])

export const isTrouble = (error: unknown) =>
  TROUBLE.has(String((error as NodeJS.ErrnoException)?.code))

/**
 * Watches the storage, which is a network mount: it can be missing, or stop
 * answering, and then a call neither returns nor fails. ready is false from
 * the first sign of that until a check passes again, and the service answers
 * 503 to new requests meanwhile instead of adding calls that wait.
 *
 * Open transfers are cut (down) only when the storage is surely gone: a check
 * that fails with an error, or one with no answer for cutAfter. A short stall
 * (the storage server pauses for some seconds now and then, issue 818) only
 * holds new requests back; the transfers already running go on.
 */
export class Mount {
  private state: "unknown" | "up" | "down" = "unknown"
  /** Open transfers were cut in this outage: the next up counts again. */
  private cut = true
  private checking = false
  private timer: NodeJS.Timeout | undefined

  constructor(
    private on: {
      /** Passes only when the storage is there and takes a write. */
      check: () => Promise<void>
      /** Runs before it counts as up, at the start and after a cut. */
      up: () => Promise<void>
      /** Runs each time it comes back. */
      back: () => void
      /** Ends what is waiting on it. */
      down: () => void
      log: (event: string, fields?: Record<string, unknown>) => void
    },
    private every = 5_000,
    private limit = 5_000,
    private cutAfter = 60_000
  ) {}

  get ready() {
    return this.state === "up"
  }

  start() {
    void this.look()
    this.timer = setInterval(this.look, this.every)
  }

  stop() {
    clearInterval(this.timer)
  }

  /** One check at a time: on a mount that does not answer each one holds a
   * thread. The one that waits returns when the mount does. */
  look = async () => {
    if (this.checking) return
    this.checking = true
    const late = setTimeout(() => this.lost("no answer"), this.limit)
    const gone = setTimeout(
      () => this.lost(`no answer for ${this.cutAfter} ms`, true),
      this.cutAfter
    )
    try {
      await this.on.check()
      clearTimeout(late)
      clearTimeout(gone)
      if (this.state !== "up") {
        if (this.cut) await this.on.up()
        this.cut = false
        this.state = "up"
        this.on.log("storage_up")
        this.on.back()
      }
    } catch (error) {
      this.lost(String(error), true)
    } finally {
      clearTimeout(late)
      clearTimeout(gone)
      this.checking = false
    }
  }

  private lost(reason: string, cut = false) {
    if (this.state !== "down") {
      this.state = "down"
      this.on.log("storage_down", { error: reason })
    }
    if (!cut || this.cut) return
    this.cut = true
    this.on.log("storage_cut", { error: reason })
    this.on.down()
  }
}
