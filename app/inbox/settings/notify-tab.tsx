"use client"

import { LaptopIcon, SmartphoneIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { ConfirmDialog } from "@/components/confirm-dialog"
import { RowMenu } from "@/components/row-menu"
import {
  SettingsGroup,
  SettingsRow,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings-list"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { pushHelp } from "@/lib/push-help"
import { pushSubscription, pushSupported } from "@/lib/push-subscription"
import { report } from "@/lib/report"

import { addDevice, removeDevice, setMail, setPushPreview } from "../actions"
import { when } from "../when"

type Device = {
  id: string
  device: string
  endpoint?: string
  last_push_at: string | null
}

// What the member calls this browser in the list.
function deviceName() {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return "iPhone"
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return "iPad"
  const os = /Android/.test(ua)
    ? "Android"
    : /Mac OS X/.test(ua)
      ? "macOS"
      : /Windows/.test(ua)
        ? "Windows"
        : "Linux"
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : "Safari"
  return `${browser}，${os}`
}

const key = (base64url: string) => {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

const modes = [
  { value: "immediate", label: "立刻寄" },
  { value: "daily", label: "每天 1 封" },
  { value: "off", label: "不寄" },
]

// The two stored modes show as the more frequent one until the member
// picks, which sets both.
const shown = (a: string, b: string) =>
  [a, b].includes("immediate")
    ? "immediate"
    : [a, b].includes("daily")
      ? "daily"
      : "off"

const phone = (device: string) => /iPhone|iPad|Android/.test(device)

// How the member hears of new messages. Push to this device is turned on only
// by a press (never on page load); the other devices are listed, each
// removable.
export function NotifyTab({
  push,
  mail,
}: {
  /** null when this portal sends no push. */
  push: { publicKey: string; devices: Device[]; preview: boolean } | null
  mail: { messages: string; tasks: string }
}) {
  const devices = push?.devices ?? []
  // null until the browser says: unsupported, or this browser's endpoint.
  const [here, setHere] = React.useState<
    "unsupported" | "off" | { endpoint: string } | null
  >(null)
  const [busy, setBusy] = React.useState(false)
  // Where to allow notifications, once the system or the browser said no.
  const [help, setHelp] = React.useState<string | null>(null)

  React.useEffect(() => {
    void pushSubscription().then((sub) => {
      setHere(
        sub
          ? { endpoint: sub.endpoint }
          : pushSupported()
            ? "off"
            : "unsupported"
      )
      if (pushSupported() && Notification.permission === "denied")
        setHelp(pushHelp())
    })
  }, [])

  const mine =
    typeof here === "object" && here
      ? devices.find((d) => d.endpoint === here.endpoint)
      : undefined

  async function turnOn() {
    setBusy(true)
    try {
      // First, with nothing awaited before it: WebKit answers "denied"
      // without asking unless the call comes straight from the press.
      const answer = await Notification.requestPermission()
      setHelp(answer === "denied" ? pushHelp() : null)
      if (answer !== "granted") {
        if (answer !== "denied") toast.error("還沒允許通知，請再按一次")
        return
      }
      const reg = await navigator.serviceWorker.register("/sw.js")
      await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key(push?.publicKey ?? ""),
      })
      const json = sub.toJSON()
      await report(
        addDevice({
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh ?? "",
          auth: json.keys?.auth ?? "",
          device: deviceName(),
        }),
        "已開啟通知"
      )
      setHere({ endpoint: sub.endpoint })
    } catch {
      toast.error("沒有開成，請再試一次")
    } finally {
      setBusy(false)
    }
  }

  async function turnOff(device: Device) {
    setBusy(true)
    try {
      await report(removeDevice({ id: device.id }), "已關閉通知")
      await (await pushSubscription())?.unsubscribe()
      setHere("off")
    } catch {
      // report already said why.
    } finally {
      setBusy(false)
    }
  }

  // Until the browser says which one this is, it would sit among the others.
  const others = here === null ? [] : devices.filter((d) => d !== mine)

  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup>
        {push &&
          (here === "unsupported" ? (
            <SettingsRow
              label="這台裝置的通知"
              value={phone(deviceName()) ? "先加到主畫面" : "瀏覽器不支援"}
            />
          ) : (
            <SettingsSwitch
              label="這台裝置的通知"
              // While it turns on or off, it shows where it is going.
              checked={busy ? !mine : !!mine}
              disabled={here === null || busy}
              onCheckedChange={(on) => {
                if (on) void turnOn()
                else if (mine) void turnOff(mine)
              }}
            />
          ))}
        {help && !mine && (
          <li
            role="alert"
            className="border-b border-border py-4 text-muted-foreground"
          >
            <p className="max-w-prose">{help}</p>
          </li>
        )}
        {push && (
          <SettingsSwitch
            label="鎖定畫面顯示內容"
            checked={push.preview}
            onCheckedChange={(on) =>
              report(setPushPreview(on), on ? "已開啟" : "已關閉").catch(
                () => {}
              )
            }
          />
        )}
        <SettingsSelect
          label="寄信通知"
          value={shown(mail.messages, mail.tasks)}
          items={modes}
          onValueChange={(mode) =>
            report(setMail(mode), "已更新").catch(() => {})
          }
        />
      </SettingsGroup>
      {others.length > 0 && (
        <SettingsGroup title="其他裝置">
          {others.map((device) => (
            <OtherDevice key={device.id} device={device} />
          ))}
        </SettingsGroup>
      )}
    </div>
  )
}

function OtherDevice({ device }: { device: Device }) {
  const [removing, setRemoving] = React.useState(false)
  return (
    <SettingsRow
      icon={phone(device.device) ? <SmartphoneIcon /> : <LaptopIcon />}
      label={device.device}
      value={device.last_push_at && when(new Date(device.last_push_at))}
    >
      <RowMenu label={device.device}>
        <DropdownMenuItem onClick={() => setRemoving(true)}>
          移除這台裝置的通知
        </DropdownMenuItem>
      </RowMenu>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`移除「${device.device}」的通知？`}
        confirmLabel="移除"
        onConfirm={() => report(removeDevice({ id: device.id }), "已移除")}
      />
    </SettingsRow>
  )
}
