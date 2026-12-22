"use client"

import {
  CheckIcon,
  CopyIcon,
  PencilIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Toggle } from "@/components/ui/toggle"
import { report } from "@/lib/report"
import { MAX_KEY_TEXT, refuseKeyText, TOO_LONG } from "@/lib/ssh-key-text"
import { cn } from "@/lib/utils"

import {
  addSshKeyAction,
  deleteSshKeyAction,
  importSshKeysAction,
  previewSshKeysAction,
  setSshServiceKeyAction,
  updateSshKeyAction,
} from "./actions"
import { day } from "./nav"

type KeyNotes = { label: string; machine: string; description: string }

const notes = (data: FormData): KeyNotes => ({
  label: String(data.get("label") ?? ""),
  machine: String(data.get("machine") ?? ""),
  description: String(data.get("description") ?? ""),
})

/** What a key says about itself: its name, where it lives, what it is for. */
function NoteFields({
  value,
  required,
  named = true,
}: {
  value?: KeyNotes
  required?: boolean
  /** False for several keys at once: each is named by its own comment. */
  named?: boolean
}) {
  return (
    <>
      {named && (
        <FormField label="名稱" required={required}>
          <Input
            name="label"
            maxLength={60}
            required={required}
            defaultValue={value?.label}
            placeholder="loki"
          />
        </FormField>
      )}
      <FormField label="機器">
        <Input
          name="machine"
          maxLength={60}
          defaultValue={value?.machine}
          placeholder="MacBook Air"
        />
      </FormField>
      <FormField label="用途">
        <Textarea
          name="description"
          rows={2}
          maxLength={200}
          defaultValue={value?.description}
          placeholder="個人筆電，開機器給我時用這把"
        />
      </FormField>
    </>
  )
}

export function AddKey() {
  async function submit(data: FormData) {
    const public_key = String(data.get("public_key") ?? "")
    // A private key stays in this browser.
    const fail = (message: string): never => {
      toast.error(message)
      throw new Error("key refused")
    }
    const refused = refuseKeyText(public_key)
    if (refused) return fail(refused)
    const outcome = await addSshKeyAction({
      public_key,
      fingerprints: data.getAll("fingerprint").map(String),
      ...notes(data),
    })
    if (outcome.error !== undefined) return fail(outcome.error)
    toast.success(
      outcome.added
        ? outcome.added > 1
          ? `已新增 ${outcome.added} 把`
          : "已新增"
        : "已更新到期日"
    )
  }

  return (
    <FormDialog
      trigger={<Button>新增金鑰</Button>}
      title="新增金鑰"
      submitLabel="新增"
      onSubmit={submit}
    >
      <KeyFields />
    </FormDialog>
  )
}

type Preview = Awaited<ReturnType<typeof previewSshKeysAction>>

const keyState = { new: null, held: "已加過", renew: "更新到期日" }

/** The key text, pasted, dropped or read from a file, and below it the keys
 * found in it, by fingerprint, before anything is saved. */
function KeyFields() {
  const [text, setText] = React.useState("")
  const [preview, setPreview] = React.useState<Preview | null>(null)
  const [chosen, setChosen] = React.useState("")
  const [dragging, setDragging] = React.useState(false)
  const fileRef = React.useRef<HTMLInputElement>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = React.useRef(0)
  React.useEffect(() => () => clearTimeout(timer.current), [])

  function read(next: string) {
    setText(next)
    clearTimeout(timer.current)
    const turn = ++latest.current
    const refused = refuseKeyText(next)
    if (refused || !next.trim()) {
      setPreview(refused ? { error: refused } : null)
      return
    }
    timer.current = setTimeout(async () => {
      const found = await previewSshKeysAction(next).catch(() => ({
        error: "檢查失敗，請再試一次",
      }))
      if (turn !== latest.current) return
      setPreview(found)
      if ("keys" in found) setChosen(found.keys[0].fingerprint)
    }, 250)
  }

  async function readFile(file?: File) {
    if (!file) return
    if (file.size > MAX_KEY_TEXT) {
      latest.current++
      setPreview({ error: TOO_LONG })
      return
    }
    const content = await file.text()
    const refused = refuseKeyText(content)
    // What the file holds is not shown when it is not a public key.
    if (refused) {
      read("")
      setPreview({ error: refused })
    } else read(content)
  }

  const found = preview && "keys" in preview ? preview : null
  const several = !!found && !found.choose && found.keys.length > 1

  return (
    <>
      <FormField label="公鑰" required>
        <Textarea
          name="public_key"
          rows={4}
          value={text}
          onChange={(event) => read(event.target.value)}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            setDragging(false)
            if (event.dataTransfer.files.length === 0) return
            event.preventDefault()
            void readFile(event.dataTransfer.files[0])
          }}
          aria-invalid={!!preview && "error" in preview}
          placeholder="ssh-ed25519 AAAA…"
          className={cn(
            "max-h-32 font-mono break-all",
            dragging && "border-ring bg-muted"
          )}
        />
      </FormField>
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => fileRef.current?.click()}
        >
          <UploadIcon />
          選擇檔案
        </Button>
        <input
          ref={fileRef}
          type="file"
          hidden
          tabIndex={-1}
          aria-label="公鑰檔案"
          onChange={(event) => {
            void readFile(event.target.files?.[0])
            event.target.value = ""
          }}
        />
      </div>
      {preview && "error" in preview && (
        <p role="alert" className="break-words text-destructive">
          {preview.error}
        </p>
      )}
      {found && (
        <ul
          aria-label={found.choose ? "選 1 把金鑰" : "會新增的金鑰"}
          role={found.choose ? "radiogroup" : undefined}
          className="flex flex-col"
        >
          {found.keys.map((key) => (
            <li key={key.fingerprint} role="presentation">
              <label className="flex min-h-14 items-center gap-3 border-b border-border py-3">
                {found.choose ? (
                  <input
                    type="radio"
                    name="fingerprint"
                    value={key.fingerprint}
                    checked={chosen === key.fingerprint}
                    onChange={() => setChosen(key.fingerprint)}
                    className="size-4 shrink-0 accent-primary"
                  />
                ) : (
                  <input
                    type="hidden"
                    name="fingerprint"
                    value={key.fingerprint}
                  />
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="font-mono break-all">{key.fingerprint}</span>
                  <span className="text-muted-foreground">
                    {[
                      key.type,
                      key.comment,
                      key.expiresAt && `${day(key.expiresAt)} 到期`,
                      keyState[key.state],
                    ]
                      .filter(Boolean)
                      .join("，")}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <NoteFields named={!several} />
    </>
  )
}

export function EditKey({ id, value }: { id: string; value: KeyNotes }) {
  return (
    <FormDialog
      trigger={
        <Button variant="ghost" size="icon" aria-label={`修改 ${value.label}`}>
          <PencilIcon />
        </Button>
      }
      title="修改金鑰"
      submitLabel="儲存"
      onSubmit={(data) =>
        report(updateSshKeyAction({ id, ...notes(data) }), "已儲存")
      }
    >
      <NoteFields value={value} required />
    </FormDialog>
  )
}

export function ImportKeys({
  hosts,
}: {
  hosts: { value: string; label: string }[]
}) {
  async function submit(data: FormData) {
    const outcome = await importSshKeysAction({
      host: String(data.get("host") ?? ""),
      username: String(data.get("username") ?? ""),
    })
    if ("error" in outcome && outcome.error) {
      toast.error(outcome.error)
      throw new Error(outcome.error)
    }
    const left = outcome.refused
      ? `，${outcome.refused} 把太弱或不支援，沒有匯入`
      : ""
    toast.success(
      (outcome.added ? `已匯入 ${outcome.added} 把` : "可用的金鑰都已經有了") +
        left
    )
  }

  return (
    <FormDialog
      trigger={<Button variant="outline">匯入</Button>}
      title="匯入金鑰"
      submitLabel="匯入"
      onSubmit={submit}
    >
      <FormField label="來源" required>
        <Select name="host" defaultValue={hosts[0]?.value} items={hosts}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {hosts.map((host) => (
              <SelectItem key={host.value} value={host.value}>
                {host.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField label="帳號" required>
        <Input name="username" maxLength={64} autoCapitalize="none" />
      </FormField>
    </FormDialog>
  )
}

/** Copies the key's authorized_keys line, to paste into a machine. */
export function CopyKey({
  label,
  line,
  what = "公鑰",
}: {
  label: string
  line: string
  what?: string
}) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`複製 ${label} 的${what}`}
      onClick={() =>
        navigator.clipboard.writeText(line).then(
          () => {
            setCopied(true)
            toast.success(`已複製${what}`)
          },
          () => toast.error("複製失敗")
        )
      }
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  )
}

export function DeleteKey({ id, label }: { id: string; label: string }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="icon" aria-label={`刪除 ${label}`}>
          <Trash2Icon />
        </Button>
      }
      title={`刪除「${label}」？`}
      confirmLabel="刪除"
      variant="destructive"
      onConfirm={() => report(deleteSshKeyAction(id), "已刪除")}
    />
  )
}

/** Which of the member's keys one service uses: a button for each key. */
export function ServiceKeys({
  service,
  keys,
  value,
}: {
  service: { slug: string; name: string }
  keys: { value: string; label: string }[]
  value: string[]
}) {
  const [pending, startTransition] = React.useTransition()
  return (
    <div
      role="group"
      aria-label={`${service.name} 用的金鑰`}
      className="flex flex-wrap justify-end gap-2"
    >
      {keys.map((key) => {
        const on = value.includes(key.value)
        return (
          <Toggle
            key={key.value}
            size="text"
            pressed={on}
            disabled={pending}
            onPressedChange={(pressed) => {
              startTransition(async () => {
                await report(
                  setSshServiceKeyAction({
                    service: service.slug,
                    id: key.value,
                    used: pressed,
                  }),
                  pressed
                    ? `${service.name} 加上 ${key.label}`
                    : `${service.name} 不再用 ${key.label}`
                ).catch(() => {})
              })
            }}
          >
            {key.label}
          </Toggle>
        )
      })}
    </div>
  )
}
