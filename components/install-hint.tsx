"use client"

import { useEffect } from "react"
import { toast } from "sonner"

// Once per device, a phone that is not yet running the installed app learns
// how to add it. iOS has no install prompt, so it gets the two taps; Android
// Chrome offers its own prompt, which the toast's button opens. Desktops and
// the installed app see nothing.
const SEEN = "portal:install-hint"

type InstallPrompt = Event & { prompt: () => Promise<void> }

export function InstallHint() {
  useEffect(() => {
    const installed =
      matchMedia("(display-mode: standalone)").matches ||
      (navigator as { standalone?: boolean }).standalone === true
    if (installed || localStorage.getItem(SEEN)) return
    const shown = () => localStorage.setItem(SEEN, "1")

    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.userAgent.includes("Macintosh") &&
        navigator.maxTouchPoints > 1)
    if (ios) {
      shown()
      toast("加到主畫面", {
        description: "點分享，再點「加入主畫面」。",
        duration: 15000,
      })
      return
    }

    if (!matchMedia("(pointer: coarse)").matches) return
    const offer = (event: Event) => {
      event.preventDefault()
      shown()
      toast("加到主畫面", {
        duration: 15000,
        action: {
          label: "安裝",
          onClick: () => void (event as InstallPrompt).prompt(),
        },
      })
    }
    addEventListener("beforeinstallprompt", offer, { once: true })
    return () => removeEventListener("beforeinstallprompt", offer)
  }, [])
  return null
}
