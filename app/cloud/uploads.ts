import { hold } from "@/lib/new-version"

// The uploads of this tab, outside React: they go on while the member moves
// between folders, and other pages. One file at a time goes straight to the
// file service over tus. After a cut it asks how much arrived and continues
// there, so a deploy, a lost network or the storage being away only pauses it.

type Job = {
  key: number
  file: File
  folder: string | null
  state: "waiting" | "sending" | "failed"
  error?: string
  /** Set once the portal made room for it. */
  id?: string
  url?: string
  sent: number
  abort: AbortController
}

export type Uploads = {
  jobs: Job[]
  /** Finished since nothing was waiting, and how large they were. */
  done: number
  doneBytes: number
}

const NONE: Uploads = { jobs: [], done: 0, doneBytes: 0 }
/** Tries in a row with nothing new arriving, about 5 minutes. */
const MAX_TRIES = 14

let state = NONE
let keys = 0
let running = false
let release: (() => void) | undefined
const listeners = new Set<() => void>()

export const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const getUploads = () => state
export const getServerUploads = () => NONE

const stay = (event: BeforeUnloadEvent) => event.preventDefault()

function set(next: Uploads) {
  state = next.jobs.length ? next : NONE
  // Leaving or reloading the page would end them.
  if (state.jobs.length && !release) {
    release = hold("work")
    window.addEventListener("beforeunload", stay)
  } else if (!state.jobs.length && release) {
    release()
    release = undefined
    window.removeEventListener("beforeunload", stay)
  }
  for (const listener of listeners) listener()
}

function update(job: Job, change: Partial<Job>) {
  Object.assign(job, change)
  set({ ...state, jobs: [...state.jobs] })
}

/** Trying again will not help; the message says why. */
class Stopped extends Error {}

async function ask(body: Record<string, unknown>, signal?: AbortSignal) {
  const response = await fetch("/cloud/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  })
  if (response.ok) return response.json()
  const { error } = await response.json().catch(() => ({ error: null }))
  if (response.status < 500) throw new Stopped(error ?? "上傳失敗")
  throw new Error("portal")
}

/** One request to the file service, with how much of its body has left. */
function tus(
  job: Job,
  method: "POST" | "HEAD" | "PATCH",
  ticket: string,
  headers: Record<string, string> = {},
  body?: Blob,
  onSent?: (bytes: number) => void
) {
  return new Promise<XMLHttpRequest>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, method === "POST" ? job.url! : `${job.url}/${job.id}`)
    xhr.setRequestHeader("tus-resumable", "1.0.0")
    xhr.setRequestHeader("authorization", `Bearer ${ticket}`)
    for (const [name, value] of Object.entries(headers))
      xhr.setRequestHeader(name, value)
    if (onSent) xhr.upload.onprogress = (event) => onSent(event.loaded)
    xhr.onload = () => {
      if (xhr.status === 507) reject(new Stopped("雲端空間滿了"))
      else if (xhr.status < 300 || xhr.status === 404) resolve(xhr)
      // An old ticket, a busy file or a service that is away: all pass.
      else reject(new Error(String(xhr.status)))
    }
    xhr.onerror = xhr.onabort = () => reject(new Error("network"))
    job.abort.signal.addEventListener("abort", () => xhr.abort(), {
      once: true,
    })
    xhr.send(body)
  })
}

async function send(job: Job) {
  const { file } = job
  const { signal } = job.abort
  let ticket: string | undefined
  let isNew = false
  if (!job.id) {
    const started = await ask(
      {
        op: "start",
        folder_id: job.folder,
        name: file.name,
        size: file.size,
      },
      signal
    )
    ticket = started.ticket
    isNew = true
    update(job, { id: started.upload_id, url: started.url })
  }
  let best = -1
  for (let tries = 0; ; tries += 1) {
    try {
      if (!ticket)
        try {
          ticket = (await ask({ op: "renew", upload_id: job.id }, signal))
            .ticket as string
        } catch (error) {
          // Everything was sent and the portal has made it a file: only the
          // last answer was lost.
          if (error instanceof Stopped && job.sent === file.size && !isNew)
            return
          throw error
        }
      let offset: number | null = null
      if (!isNew) {
        const head = await tus(job, "HEAD", ticket)
        if (head.status !== 404)
          offset = Number(head.getResponseHeader("upload-offset"))
      }
      if (offset === null) {
        isNew = false
        await tus(job, "POST", ticket, { "upload-length": String(file.size) })
        offset = 0
      }
      if (offset > best) {
        best = offset
        tries = 0
      }
      const from = offset
      update(job, { sent: from })
      if (from === file.size) return
      const end = await tus(
        job,
        "PATCH",
        ticket,
        {
          "upload-offset": String(from),
          "content-type": "application/offset+octet-stream",
        },
        file.slice(from),
        (bytes) => update(job, { sent: Math.min(file.size, from + bytes) })
      )
      if (end.status === 204) return update(job, { sent: file.size })
    } catch (error) {
      if (error instanceof Stopped || signal.aborted) throw error
      if (tries >= MAX_TRIES) throw new Stopped("連不上")
    }
    ticket = undefined
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(30, 2 ** tries) * 1000)
    )
    if (signal.aborted) throw new Error("cancelled")
  }
}

async function run() {
  if (running) return
  running = true
  for (;;) {
    const job = state.jobs.find((j) => j.state === "waiting")
    if (!job) break
    update(job, { state: "sending" })
    try {
      await send(job)
      set({
        jobs: state.jobs.filter((j) => j !== job),
        done: state.done + 1,
        doneBytes: state.doneBytes + job.file.size,
      })
    } catch (error) {
      if (!job.abort.signal.aborted)
        update(job, {
          state: "failed",
          error: error instanceof Stopped ? error.message : "上傳失敗",
        })
    }
  }
  running = false
}

export function upload(files: File[], folder: string | null) {
  if (!files.length) return
  const jobs = files.map((file) => ({
    key: (keys += 1),
    file,
    folder,
    state: "waiting" as const,
    sent: 0,
    abort: new AbortController(),
  }))
  set({ ...state, jobs: [...state.jobs, ...jobs] })
  void run()
}

export function retry(key: number) {
  const job = state.jobs.find((j) => j.key === key)
  if (!job) return
  update(job, { state: "waiting", error: undefined })
  void run()
}

export function cancel(key: number) {
  const job = state.jobs.find((j) => j.key === key)
  if (!job) return
  job.abort.abort()
  set({ ...state, jobs: state.jobs.filter((j) => j !== job) })
  // Best effort: the portal drops an unfinished one after a day anyway.
  if (job.id) void ask({ op: "cancel", upload_id: job.id }).catch(() => {})
}
