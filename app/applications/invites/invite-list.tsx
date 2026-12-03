"use client"

import { CheckIcon, CopyIcon } from "lucide-react"
import Link from "next/link"
import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { FormField } from "@/components/form-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { taipeiTime } from "@/lib/applications/review-display"
import type { InviteView } from "@/lib/applications/views"
import { report } from "@/lib/report"

import { createInvite, revokeInvite } from "../actions"

const STATUS_TEXT = {
  active: "有效",
  used: "已使用",
  expired: "已過期",
  revoked: "已撤銷",
} as const

// Revoking an invite that was used comes back as the generic wrong-state
// refusal; say what it means here.
const USED_TEXT = "這條邀請已經用掉，不能撤銷"
const WRONG_STATE = "這筆申請目前的狀態不能做這件事"

function CreateInvite() {
  const [open, setOpen] = React.useState(false)
  const [pending, startTransition] = React.useTransition()
  const [link, setLink] = React.useState<string>()
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  function change(next: boolean) {
    if (pending) return
    setOpen(next)
    // The link is dropped with the dialog; it cannot be shown again.
    if (!next) {
      setLink(undefined)
      setCopied(false)
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = String(new FormData(event.currentTarget).get("name") ?? "")
    startTransition(async () => {
      const result = await createInvite({ name })
      if (result.error) toast.error(result.error)
      else setLink(result.link)
    })
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger render={<Button>新增邀請</Button>} />
      <DialogContent showCloseButton={false}>
        {link ? (
          <div className="flex flex-col gap-6">
            <DialogHeader className="pr-0">
              <DialogTitle>申請連結</DialogTitle>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={link}
                aria-label="申請連結"
                className="font-mono"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button
                variant="outline"
                size="icon"
                aria-label="複製連結"
                onClick={() =>
                  navigator.clipboard.writeText(link).then(
                    () => {
                      setCopied(true)
                      toast.success("已複製連結")
                    },
                    () => toast.error("複製失敗")
                  )
                }
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </div>
            <p className="text-muted-foreground">
              關掉後就無法再看到這個連結，請現在複製交給申請人。
            </p>
            <DialogFooter>
              <DialogClose render={<Button type="button" />}>關閉</DialogClose>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-6">
            <DialogHeader className="pr-0">
              <DialogTitle>新增邀請</DialogTitle>
            </DialogHeader>
            <fieldset disabled={pending} className="flex flex-col gap-4">
              <FormField label="名字" required>
                <Input name="name" maxLength={64} required />
              </FormField>
            </fieldset>
            <DialogFooter>
              <DialogClose
                disabled={pending}
                render={<Button type="button" variant="outline" />}
              >
                取消
              </DialogClose>
              <Button type="submit" disabled={pending}>
                {pending ? "新增中…" : "新增"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Revoke({ invite }: { invite: InviteView }) {
  const label = invite.name ?? "這條邀請"
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">撤銷</Button>}
      title={`撤銷「${label}」？`}
      confirmLabel="撤銷"
      onConfirm={async () => {
        const result = await revokeInvite({ id: invite.id })
        await report(
          Promise.resolve(
            result.error === WRONG_STATE ? { error: USED_TEXT } : result
          ),
          "已撤銷"
        )
      }}
    />
  )
}

export function InviteList({
  invites,
  names,
}: {
  invites: InviteView[]
  /** Member id to name, for who made each invite. */
  names: Record<string, string>
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex justify-end">
        <CreateInvite />
      </div>
      {invites.length === 0 ? (
        <EmptyState noun="邀請" />
      ) : (
        <ul className="flex flex-col">
          {invites.map((invite) => (
            <li
              key={invite.id}
              className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-2"
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {invite.name ?? "已清除"}
              </span>
              <span className="text-muted-foreground">
                {(invite.createdBy && names[invite.createdBy]) ||
                  "已刪除的成員"}
              </span>
              <span className="text-muted-foreground tabular-nums">
                到期 {taipeiTime(invite.expiresAt)}
              </span>
              {invite.status === "used" && invite.usedByApplicationId ? (
                <Link
                  href={`/applications#${invite.usedByApplicationId}`}
                  prefetch
                  className="underline-offset-4 hover:underline"
                >
                  <Badge variant="muted">{STATUS_TEXT.used}</Badge>
                </Link>
              ) : (
                <Badge
                  variant={invite.status === "active" ? "success" : "muted"}
                >
                  {STATUS_TEXT[invite.status]}
                </Badge>
              )}
              {invite.status === "active" && <Revoke invite={invite} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
