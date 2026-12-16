"use client"

import {
  DownloadIcon,
  FileIcon,
  ImageIcon,
  RotateCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ImageViewer } from "@/components/image-viewer"
import { cn } from "@/lib/utils"

import { attachCloudFile, removeFile } from "../actions"
import type { CloudFile } from "./cloud-picker"

// Files in chat (issue 519): what waits under the composer while it
// uploads, and what a sent message shows. Each file uploads as soon as it
// is picked, pasted or dropped; the message goes once all are up.

export type SentFile = {
  id: string
  name: string
  kind: "image" | "file"
  content_type: string
  size: number
  width: number | null
  height: number | null
}

export const MAX_BYTES = 25 * 1024 * 1024
const MAX_FILES = 10
const url = (id: string, variant: "thumb" | "large" | "full") =>
  `/chat/files/${id}/${variant}`

/** A lone image's box: at most 320px either way, its own shape. With
 * these as width and height the browser keeps its room before it loads. */
function single(f: SentFile) {
  const w = f.width ?? 320
  const h = f.height ?? 240
  const width = Math.round(Math.min(w, 320, (320 * w) / h))
  return { width, height: Math.round((width * h) / w) }
}

export function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

type Upload = {
  key: string
  file: File
  state: "uploading" | "error" | "done"
  progress: number
  error?: string
  sent?: SentFile
  /** Copied from the member's cloud, not sent from this device. */
  cloud?: CloudFile
  abort?: () => void
}

/** What was uploaded and not sent, kept in this tab: a page that loads
 * again (a deploy, a reload) still has the files. Storage can be off. */
function readKept(key: string): SentFile[] {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "[]")
  } catch {
    return []
  }
}
function keepFiles(key: string, files: SentFile[]) {
  try {
    if (files.length) sessionStorage.setItem(key, JSON.stringify(files))
    else sessionStorage.removeItem(key)
  } catch {}
}

/** Uploads for one composer: add, retry, remove, and what to send. box
 * names the composer: whose it is, and in which channel. */
export function useUploads(channelId: string, box: string) {
  const kept = `uploads:${box}`
  const [list, setList] = React.useState<Upload[]>([])
  React.useEffect(() => {
    const files = readKept(kept)
    if (!files.length) return
    queueMicrotask(() =>
      setList((all) => [
        ...files
          .filter((f) => !all.some((u) => u.sent?.id === f.id))
          .map((sent) => ({
            key: sent.id,
            file: new File([], sent.name, { type: sent.content_type }),
            state: "done" as const,
            progress: 1,
            sent,
          })),
        ...all,
      ])
    )
  }, [kept])
  React.useEffect(() => {
    keepFiles(
      kept,
      list.flatMap((u) => (u.sent ? [u.sent] : []))
    )
  }, [kept, list])
  const patch = (key: string, change: Partial<Upload>) =>
    setList((all) => all.map((u) => (u.key === key ? { ...u, ...change } : u)))

  function start(key: string, file: File) {
    const xhr = new XMLHttpRequest()
    const query = new URLSearchParams({ channel: channelId, name: file.name })
    xhr.open("PUT", `/api/chat/upload?${query}`)
    xhr.upload.onprogress = (event) =>
      event.lengthComputable &&
      patch(key, { progress: event.loaded / event.total })
    xhr.onload = () => {
      let data: { error?: string } & Partial<SentFile> & {
          attachment_id?: string
        } = {}
      try {
        data = JSON.parse(xhr.responseText)
      } catch {}
      if (xhr.status === 200 && data.attachment_id)
        patch(key, {
          state: "done",
          progress: 1,
          sent: { ...(data as SentFile), id: data.attachment_id },
        })
      else patch(key, { state: "error", error: data.error ?? "上傳失敗" })
    }
    xhr.onerror = () => patch(key, { state: "error", error: "上傳失敗" })
    xhr.send(file)
    patch(key, { state: "uploading", progress: 0, abort: () => xhr.abort() })
  }

  async function copy(key: string, from: CloudFile) {
    patch(key, { state: "uploading" })
    const { result, error } = await attachCloudFile(channelId, from.id).catch(
      () => ({ result: undefined, error: "附加失敗" })
    )
    if (result)
      patch(key, {
        state: "done",
        progress: 1,
        sent: { ...result, id: result.attachment_id },
      })
    else patch(key, { state: "error", error })
  }

  function addCloud(files: CloudFile[]) {
    for (const cloud of files) {
      const key = crypto.randomUUID()
      setList((all) => [
        ...all,
        {
          key,
          file: new File([], cloud.name),
          cloud,
          state: "uploading",
          progress: 0,
        },
      ])
      void copy(key, cloud)
    }
  }

  function add(files: File[]) {
    const room = MAX_FILES - list.length
    if (files.length > room) toast.error(`一則最多 ${MAX_FILES} 個檔案`)
    for (const file of files.slice(0, Math.max(room, 0))) {
      const key = crypto.randomUUID()
      const big = file.size > MAX_BYTES
      setList((all) => [
        ...all,
        {
          key,
          file,
          state: big ? "error" : "uploading",
          progress: 0,
          error: big ? "超過 25 MB" : undefined,
        },
      ])
      if (!big) start(key, file)
    }
  }

  function remove(key: string) {
    const u = list.find((x) => x.key === key)
    if (!u) return
    u.abort?.()
    // An upload already stored is deleted from storage, not just hidden.
    if (u.sent) void removeFile(u.sent.id)
    setList((all) => all.filter((x) => x.key !== key))
  }

  return {
    list,
    add,
    addCloud,
    room: Math.max(0, MAX_FILES - list.length),
    remove,
    retry: (key: string) => {
      const u = list.find((x) => x.key === key)
      if (u?.cloud) void copy(key, u.cloud)
      else if (u && u.file.size <= MAX_BYTES) start(key, u.file)
    },
    ids: list.flatMap((u) => (u.sent ? [u.sent.id] : [])),
    ready: list.length > 0 && list.every((u) => u.state === "done"),
    busy: list.some((u) => u.state !== "done"),
    clear: () => setList([]),
  }
}

export function UploadTray({
  uploads,
}: {
  uploads: ReturnType<typeof useUploads>
}) {
  if (!uploads.list.length) return null
  return (
    <AttachmentGroup className="mb-2" aria-label="要傳的檔案">
      {uploads.list.map((u) => (
        <Attachment key={u.key} state={u.state}>
          <AttachmentMedia>
            {u.sent?.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element -- served by /chat/files behind the session
              <img src={url(u.sent.id, "thumb")} alt="" />
            ) : u.file.type.startsWith("image/") ? (
              <ImageIcon />
            ) : (
              <FileIcon />
            )}
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle>{u.file.name || "貼上的圖片"}</AttachmentTitle>
            <AttachmentDescription>
              {u.state === "error"
                ? u.error
                : u.state === "uploading"
                  ? u.cloud
                    ? "附加中"
                    : `上傳中 ${Math.round(u.progress * 100)}%`
                  : size(u.sent?.size ?? u.file.size)}
            </AttachmentDescription>
          </AttachmentContent>
          <AttachmentActions>
            {u.state === "error" && u.file.size <= MAX_BYTES && (
              <AttachmentAction
                aria-label="重試"
                onClick={() => uploads.retry(u.key)}
              >
                <RotateCwIcon />
              </AttachmentAction>
            )}
            <AttachmentAction
              aria-label="移除"
              onClick={() => uploads.remove(u.key)}
            >
              <XIcon />
            </AttachmentAction>
          </AttachmentActions>
        </Attachment>
      ))}
    </AttachmentGroup>
  )
}

/** Files dragged anywhere onto the page; true while they hover. */
export function useDroppedFiles(
  enabled: boolean,
  onFiles: (files: File[]) => void
) {
  const [over, setOver] = React.useState(false)
  const latest = React.useRef(onFiles)
  React.useEffect(() => {
    latest.current = onFiles
  })
  React.useEffect(() => {
    if (!enabled) return
    let depth = 0
    const hasFiles = (e: DragEvent) =>
      !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth += 1
      setOver(true)
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const overIt = (e: DragEvent) => hasFiles(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = 0
      setOver(false)
      // The composer takes a drop on itself (and prevents the default):
      // only the overlay ends here, so the files are not added twice.
      if (e.defaultPrevented) return
      e.preventDefault()
      const files = Array.from(e.dataTransfer!.files)
      if (files.length) latest.current(files)
    }
    window.addEventListener("dragenter", enter)
    window.addEventListener("dragleave", leave)
    window.addEventListener("dragover", overIt)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragenter", enter)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("dragover", overIt)
      window.removeEventListener("drop", drop)
    }
  }, [enabled])
  return over
}

export function DropOverlay({ show }: { show: boolean }) {
  if (!show) return null
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm"
    >
      <div className="rounded-menu border-2 border-dashed border-primary px-8 py-6 font-medium text-primary">
        放開即上傳
      </div>
    </div>
  )
}

/** The pictures of an own message, each with a button that removes it. */
export function RemovePictures({
  files,
  onClose,
}: {
  files: SentFile[] | null
  onClose: () => void
}) {
  const pictures = files?.filter((f) => f.kind === "image") ?? []
  const [busy, setBusy] = React.useState(false)

  async function remove(f: SentFile) {
    setBusy(true)
    const { error } = await removeFile(f.id)
    setBusy(false)
    if (error) toast.error(error)
    else if (pictures.length < 2) onClose()
  }

  return (
    <Dialog open={pictures.length > 0} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>移除圖片</DialogTitle>
        </DialogHeader>
        <AttachmentGroup>
          {pictures.map((f) => (
            <Attachment key={f.id}>
              <AttachmentMedia>
                {/* eslint-disable-next-line @next/next/no-img-element -- served by /chat/files behind the session */}
                <img src={url(f.id, "thumb")} alt="" />
              </AttachmentMedia>
              <AttachmentContent>
                <AttachmentTitle>{f.name}</AttachmentTitle>
                <AttachmentDescription>{size(f.size)}</AttachmentDescription>
              </AttachmentContent>
              <AttachmentActions>
                <AttachmentAction
                  aria-label={`移除 ${f.name}`}
                  disabled={busy}
                  onClick={() => void remove(f)}
                >
                  <Trash2Icon />
                </AttachmentAction>
              </AttachmentActions>
            </Attachment>
          ))}
        </AttachmentGroup>
      </DialogContent>
    </Dialog>
  )
}

/** One image in a message. Its box pulses until the image is there; one
 * that fails (the portal was restarting) is asked for again by itself. */
function Thumb({
  file: f,
  alone,
  onOpen,
}: {
  file: SentFile
  alone: boolean
  onOpen: () => void
}) {
  const [loaded, setLoaded] = React.useState(false)
  const [tries, setTries] = React.useState(0)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const again = () => {
    clearTimeout(timer.current)
    if (tries < 5)
      timer.current = setTimeout(() => setTries(tries + 1), 1000 * 2 ** tries)
  }
  React.useEffect(() => () => clearTimeout(timer.current), [])
  const src = url(f.id, f.content_type === "image/gif" ? "full" : "thumb")
  return (
    <button
      type="button"
      aria-label={`看大圖 ${f.name}`}
      onClick={onOpen}
      className={cn(
        "overflow-hidden rounded-control bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        !loaded && "animate-pulse"
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- served by /chat/files behind the session */}
      <img
        // It may be done, or have failed, before React takes the page over.
        ref={(img) => {
          if (!img?.complete) return
          if (img.naturalWidth) setLoaded(true)
          else if (!timer.current) again()
        }}
        src={tries ? `${src}?try=${tries}` : src}
        alt={f.name}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={again}
        {...(alone
          ? single(f)
          : { width: f.width ?? undefined, height: f.height ?? undefined })}
        className={cn(
          "block",
          alone ? "h-auto max-w-full" : "aspect-square size-full object-cover"
        )}
      />
    </button>
  )
}

/** A sent message's files: images as images (tap opens them alone on the
 * screen; removing is in the message's menu), the rest as rows
 * to download. own lets the sender remove one. */
export function MessageFiles({
  files,
  own,
}: {
  files: SentFile[]
  own: boolean
}) {
  const [open, setOpen] = React.useState<number | null>(null)
  const images = files.filter((f) => f.kind === "image")
  const others = files.filter((f) => f.kind === "file")

  async function drop(f: SentFile) {
    const { error } = await removeFile(f.id)
    if (error) toast.error(error)
  }

  return (
    <div className="mt-1 flex min-w-0 flex-col gap-2">
      {images.length > 0 && (
        <div
          className={cn(
            "grid max-w-full gap-1",
            images.length === 1
              ? "w-fit"
              : images.length % 3 === 0 || images.length > 4
                ? "w-full max-w-96 grid-cols-3"
                : "w-full max-w-80 grid-cols-2"
          )}
        >
          {images.map((f, index) => (
            <Thumb
              key={f.id}
              file={f}
              alone={images.length === 1}
              onOpen={() => setOpen(index)}
            />
          ))}
        </div>
      )}
      {others.length > 0 && (
        <AttachmentGroup className="max-w-96">
          {others.map((f) => (
            <Attachment key={f.id}>
              <AttachmentTrigger
                render={<a href={url(f.id, "full")} download={f.name} />}
                aria-label={`下載 ${f.name}`}
              />
              <AttachmentMedia>
                <FileIcon />
              </AttachmentMedia>
              <AttachmentContent>
                <AttachmentTitle>{f.name}</AttachmentTitle>
                <AttachmentDescription>{size(f.size)}</AttachmentDescription>
              </AttachmentContent>
              <AttachmentActions>
                {own ? (
                  <AttachmentAction
                    aria-label={`移除 ${f.name}`}
                    onClick={() => void drop(f)}
                  >
                    <Trash2Icon />
                  </AttachmentAction>
                ) : (
                  <DownloadIcon className="text-muted-foreground" />
                )}
              </AttachmentActions>
            </Attachment>
          ))}
        </AttachmentGroup>
      )}
      <ImageViewer
        images={images.map((f) => ({
          src: url(f.id, "large"),
          alt: f.name,
          download: `${url(f.id, "full")}?download`,
        }))}
        index={open}
        onIndexChange={setOpen}
      />
    </div>
  )
}
