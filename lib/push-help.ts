import { installedApp } from "@/lib/installed-app"

// Where a member allows notifications after the system or the browser said
// no: a page may not ask again by itself. The caller adds what to do after.
// An installed Safari app has its own entry in the system's settings
// (support.apple.com/104996).
export function pushHelp() {
  const ua = navigator.userAgent
  const ios =
    /iPhone|iPad|iPod/.test(ua) ||
    (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)
  if (ios) return "到 設定 > 通知 > WinLab，打開「允許通知」"
  const safari = ua.includes("Macintosh") && !/Chrome|Firefox/.test(ua)
  if (safari && installedApp())
    return "到 系統設定 > 通知 > WinLab，打開「允許通知」"
  if (safari)
    return "到 Safari 設定 > 網站 > 通知，把 portal.winlab.tw 改成「允許」"
  return "按網址列左邊的圖示，把通知改成「允許」"
}
