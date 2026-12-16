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
 * 503 meanwhile instead of adding calls that wait.
 */
export class Mount {
  private state: "unknown" | "up" | "down" = "unknown"
  private checking = false
  private timer: NodeJS.Timeout | undefined

  constructor(
    private on: {
      /** Passes only when the storage is there and takes a write. */
      check: () => Promise<void>
      /** Runs before it counts as up, each time it comes back. */
      up: () => Promise<void>
      /** Runs once it does. */
      back: () => void
      /** Ends what is waiting on it. */
      down: () => void
      log: (event: string, fields?: Record<string, unknown>) => void
    },
    private every = 5_000,
    private limit = 5_000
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
    try {
      await this.on.check()
      clearTimeout(late)
      if (this.state !== "up") {
        await this.on.up()
        this.state = "up"
        this.on.log("storage_up")
        this.on.back()
      }
    } catch (error) {
      this.lost(String(error))
    } finally {
      clearTimeout(late)
      this.checking = false
    }
  }

  private lost(reason: string) {
    if (this.state === "down") return
    this.state = "down"
    this.on.log("storage_down", { error: reason })
    this.on.down()
  }
}
