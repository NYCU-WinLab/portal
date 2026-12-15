"use client"

import * as React from "react"
import { toast } from "sonner"

import { FieldList, FieldRow } from "@/components/field-list"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { pushHelp } from "@/lib/push-help"
import { pushSubscription, pushSupported } from "@/lib/push-subscription"
import { report } from "@/lib/report"

import { addDevice, removeDevice, setPushPreview } from "../actions"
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

// Push to this device: turned on only by a press (never on page load), and
// listed with the member's other devices, each removable.
export function PushForm({
  publicKey,
  devices,
  preview,
}: {
  publicKey: string
  devices: Device[]
  preview: boolean
}) {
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
        applicationServerKey: key(publicKey),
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
    await report(removeDevice({ id: device.id }), "已移除").catch(() => {})
    if (device === mine) {
      await (await pushSubscription())?.unsubscribe()
      setHere("off")
    }
  }

  return (
    <FieldList>
      <FieldRow label="通知">
        <div className="flex flex-col gap-2">
          {devices.length > 0 && (
            <ul className="flex flex-col">
              {devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">
                    {d.device}
                    {d === mine && "（這台）"}
                  </span>
                  {d.last_push_at && (
                    <span className="text-muted-foreground">
                      {when(new Date(d.last_push_at))}
                    </span>
                  )}
                  <Button variant="ghost" onClick={() => void turnOff(d)}>
                    移除
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {here === "unsupported" ? (
            <span className="text-muted-foreground">iPhone 請先加到主畫面</span>
          ) : (
            here !== null &&
            !mine && (
              <>
                <Button
                  variant="outline"
                  className="self-start"
                  disabled={busy}
                  onClick={() => void turnOn()}
                >
                  開啟
                </Button>
                {help && (
                  <span role="alert" className="text-muted-foreground">
                    {help}
                  </span>
                )}
              </>
            )
          )}
        </div>
      </FieldRow>
      <FieldRow label="鎖定畫面顯示內容">
        <Switch
          checked={preview}
          aria-label="鎖定畫面顯示內容"
          onCheckedChange={(on) =>
            report(setPushPreview(on), on ? "已開啟" : "已關閉").catch(() => {})
          }
        />
      </FieldRow>
    </FieldList>
  )
}
