"use client"

import { Trash2Icon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { report } from "@/lib/report"

import { createDrivePasswordAction, revokeDrivePasswordAction } from "./actions"

export function CreateDrivePassword({
  address,
  user,
}: {
  address: string
  user: string
}) {
  const [password, setPassword] = React.useState<string | null>(null)

  async function submit(data: FormData) {
    const { password, error } = await createDrivePasswordAction(
      String(data.get("name") ?? "")
    )
    if (error) {
      toast.error(error)
      throw new Error(error)
    }
    setPassword(password!)
  }

  return (
    <>
      <FormDialog
        trigger={<Button>新增裝置</Button>}
        title="新增裝置"
        submitLabel="建立密碼"
        onSubmit={submit}
      >
        <FormField label="裝置名稱" required>
          <Input name="name" maxLength={60} placeholder="我的 MacBook" />
        </FormField>
      </FormDialog>
      <Dialog
        open={password !== null}
        onOpenChange={(open) => !open && setPassword(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>密碼只顯示這一次</DialogTitle>
          </DialogHeader>
          <dl className="flex flex-col gap-2">
            {[
              ["位址", address],
              ["使用者名稱", user],
              ["密碼", password],
            ].map(([label, value]) => (
              <div key={label} className="flex flex-col">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-mono break-all select-all">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground">
            在這台裝置連線時輸入，讓它記住密碼。拿到密碼的人能開你的雲端檔案，不要傳給別人。
          </p>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function RevokeDrivePassword({
  id,
  name,
}: {
  id: string
  name: string
}) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="icon" aria-label={`撤銷 ${name}`}>
          <Trash2Icon />
        </Button>
      }
      title={`撤銷「${name}」？`}
      confirmLabel="撤銷"
      variant="destructive"
      onConfirm={() => report(revokeDrivePasswordAction(id), "已撤銷")}
    />
  )
}
