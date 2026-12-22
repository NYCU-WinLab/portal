"use client"

import { PencilIcon, Trash2Icon } from "lucide-react"
import * as React from "react"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { FormDialog, FormField } from "@/components/form-dialog"
import { SettingsGroup, SettingsSwitch } from "@/components/settings-list"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { report } from "@/lib/report"

import {
  confirmSshCaAction,
  deleteSshCaAction,
  registerSshCaAction,
} from "../actions"

type Service = { slug: string; name: string }

export type Ca = {
  id: string
  label: string
  description: string | null
  public_key: string
  principals: string[]
  source_addresses: string[]
  services: string[]
}

const words = (data: FormData, name: string) =>
  String(data.get(name) ?? "")
    .split(/[\s,，、]+/)
    .filter(Boolean)

/** Registers a CA, or changes the one given: its key stays. */
export function CaForm({ ca, services }: { ca?: Ca; services: Service[] }) {
  const [on, setOn] = React.useState(() => new Set(ca?.services))
  return (
    <FormDialog
      trigger={
        ca ? (
          <Button variant="ghost" size="icon" aria-label={`修改 ${ca.label}`}>
            <PencilIcon />
          </Button>
        ) : (
          <Button variant="outline">登記 CA</Button>
        )
      }
      onOpenChange={(open) => {
        if (open) setOn(new Set(ca?.services))
      }}
      title={ca ? `修改「${ca.label}」` : "登記 CA"}
      submitLabel={ca ? "儲存" : "登記"}
      onSubmit={(data) =>
        report(
          registerSshCaAction({
            public_key: ca?.public_key ?? String(data.get("public_key") ?? ""),
            label: String(data.get("label") ?? ""),
            description: String(data.get("description") ?? ""),
            principals: words(data, "principals"),
            source_addresses: words(data, "sources"),
            services: [...on],
          }),
          ca ? "已儲存" : "已登記"
        )
      }
    >
      {!ca && (
        <FormField label="CA 公鑰" required>
          <Textarea
            name="public_key"
            rows={3}
            maxLength={8192}
            placeholder="ssh-ed25519 AAAA…"
            className="font-mono break-all"
          />
        </FormField>
      )}
      <FormField label="Principal" required>
        <Input
          name="principals"
          defaultValue={ca?.principals.join(", ")}
          autoCapitalize="none"
          placeholder="my-agent"
        />
      </FormField>
      <FormField label="來源位址" required>
        <Textarea
          name="sources"
          rows={2}
          defaultValue={ca?.source_addresses.join("\n")}
          placeholder="203.0.113.0/24"
        />
      </FormField>
      <SettingsGroup title="能登入的服務">
        {services.map((service) => (
          <SettingsSwitch
            key={service.slug}
            label={service.name}
            checked={on.has(service.slug)}
            onCheckedChange={(next) =>
              setOn((before) => {
                const after = new Set(before)
                if (next) after.add(service.slug)
                else after.delete(service.slug)
                return after
              })
            }
          />
        ))}
      </SettingsGroup>
      <FormField label="名稱">
        <Input name="label" maxLength={60} defaultValue={ca?.label} />
      </FormField>
      <FormField label="用途">
        <Input
          name="description"
          maxLength={200}
          defaultValue={ca?.description ?? ""}
        />
      </FormField>
    </FormDialog>
  )
}

/** Lets in a CA that waits, or restores one that expired. */
export function ConfirmCa({
  id,
  label,
  verb,
}: {
  id: string
  label: string
  verb: "確認" | "恢復"
}) {
  const [pending, startTransition] = React.useTransition()
  return (
    <Button
      variant="outline"
      disabled={pending}
      aria-label={`${verb} ${label}`}
      onClick={() =>
        startTransition(async () => {
          await report(confirmSshCaAction(id), `已${verb}`).catch(() => {})
        })
      }
    >
      {verb}
    </Button>
  )
}

export function DeleteCa({ id, label }: { id: string; label: string }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="icon" aria-label={`拿掉 ${label}`}>
          <Trash2Icon />
        </Button>
      }
      title={`拿掉「${label}」？主機讀到新名單就失效，通常 1 分鐘內`}
      confirmLabel="拿掉"
      variant="destructive"
      onConfirm={() => report(deleteSshCaAction(id), "已拿掉")}
    />
  )
}
