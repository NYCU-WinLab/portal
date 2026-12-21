import type { Receipt, Storage } from "./storage"
import { type Keys, signTicket } from "./ticket"

/**
 * Tells Portal about finished uploads until it answers. Each receipt is a
 * file, so one that Portal missed (it was being deployed) or that this
 * process never sent (it stopped) goes out later.
 */
export class Receipts {
  private running = false
  private again = false
  private timer: NodeJS.Timeout | undefined

  constructor(
    private storage: Storage,
    private keys: Keys,
    private url: string,
    private log: (event: string, fields?: Record<string, unknown>) => void,
    /** False while the storage is away. */
    private ready: () => boolean,
    private every = 5_000
  ) {}

  start() {
    this.send()
    this.timer = setInterval(() => this.send(), this.every)
  }

  stop() {
    clearInterval(this.timer)
  }

  /** Tells Portal about one upload now; its answer, or null when it gave
   * none (the receipt stays, and goes out again later). */
  deliver = async (receipt: Receipt) => {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await signTicket(this.keys, { op: "receipt", ...receipt })}`,
      },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null)
    const answer = response?.ok
      ? ((await response.json().catch(() => null)) as { state?: string } | null)
      : null
    if (answer?.state === "stored") await this.storage.dropReceipt(receipt.id)
    // Only Portal's own word removes a file. A 404 from a proxy or a wrong
    // address is a failure like any other.
    else if (answer?.state === "gone") await this.storage.remove(receipt.id)
    else {
      this.log("receipt_failed", { status: response?.status ?? null })
      return null
    }
    return answer.state
  }

  send = () => {
    this.again = true
    if (!this.running && this.ready()) void this.drain()
  }

  private async drain() {
    this.running = true
    try {
      while (this.again) {
        this.again = false
        for (const receipt of await this.storage.receipts())
          if (!(await this.deliver(receipt)))
            throw new Error("Portal did not take a receipt")
      }
    } catch (error) {
      this.log("receipt_failed", { error: String(error) })
    } finally {
      this.running = false
    }
  }
}
