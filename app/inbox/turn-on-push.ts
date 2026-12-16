import { toast } from "sonner"

import { report } from "@/lib/report"

import { addDevice } from "./actions"

// What the member calls this browser in the list of devices.
export function deviceName() {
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

/** Turns push on for this device: asks the browser, subscribes and saves the
 * subscription. Call it straight from a press, with nothing awaited before.
 * Says in a toast how it went, except for "denied", which the caller explains
 * with pushHelp. */
export async function turnOnPush(
  publicKey: string
): Promise<{ endpoint: string } | "denied" | "failed"> {
  try {
    // First, with nothing awaited before it: WebKit answers "denied"
    // without asking unless the call comes straight from the press.
    const answer = await Notification.requestPermission()
    if (answer === "denied") return "denied"
    if (answer !== "granted") {
      toast.error("還沒允許通知，請再按一次")
      return "failed"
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
    return { endpoint: sub.endpoint }
  } catch {
    toast.error("沒有開成，請再試一次")
    return "failed"
  }
}
