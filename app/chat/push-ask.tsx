"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { installedApp } from "@/lib/installed-app"
import { deviceName, key } from "@/lib/push-device"
import { pushHelp } from "@/lib/push-help"
import { pushSupported } from "@/lib/push-subscription"
import { report } from "@/lib/report"

import { addDevice } from "../inbox/actions"

// Once per device, above the conversation list: asks whether to notify this
// device about direct messages and mentions. The turn-on button asks the
// browser straight from the press; the dismiss button hides it for good here
// (the switch stays in settings).
const SEEN = "portal:push-ask"

const noSubscription = () => () => {}

const ios = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1)

export function PushAsk({ publicKey }: { publicKey: string }) {
  // "ask" until pressed; "help" after a refusal, where to allow it.
  const [state, setState] = React.useState<"ask" | "help" | "hidden">("ask")
  const [busy, setBusy] = React.useState(false)
  // Read from the browser, so never on the server.
  const eligible = React.useSyncExternalStore(
    noSubscription,
    () =>
      // Safari tabs on iPhone cannot get pushes: only the home-screen app can.
      pushSupported() &&
      (!ios() || installedApp()) &&
      Notification.permission === "default" &&
      !localStorage.getItem(SEEN),
    () => false
  )

  async function turnOn() {
    setBusy(true)
    try {
      // First, with nothing awaited before it: WebKit answers "denied"
      // without asking unless the call comes straight from the press.
      const answer = await Notification.requestPermission()
      if (answer === "denied") return setState("help")
      if (answer !== "granted") return toast.error("還沒允許通知，請再按一次")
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
      setState("hidden")
    } catch {
      toast.error("沒有開成，請再試一次")
    } finally {
      setBusy(false)
    }
  }

  function dismiss() {
    localStorage.setItem(SEEN, "1")
    setState("hidden")
  }

  if (state === "hidden" || !(eligible || state === "help")) return null
  return (
    <div
      role={state === "help" ? "alert" : undefined}
      className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-3 text-muted-foreground"
    >
      <p className="max-w-measure min-w-0 flex-1">
        {state === "help" ? pushHelp() : "通知這台裝置？"}
      </p>
      {state === "ask" && (
        <Button disabled={busy} onClick={() => void turnOn()}>
          開啟
        </Button>
      )}
      <Button variant="ghost" onClick={dismiss}>
        {state === "ask" ? "不用" : "關閉"}
      </Button>
    </div>
  )
}
