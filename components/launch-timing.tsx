"use client"

import { useEffect } from "react"

import { installedApp } from "@/lib/installed-app"

// Once per launch of the installed app, reports how long it took to open.
export function LaunchTiming() {
  useEffect(() => {
    const [page] = performance.getEntriesByType(
      "navigation"
    ) as PerformanceNavigationTiming[]
    if (!page || !installedApp() || sessionStorage.getItem("portal:launched"))
      return
    sessionStorage.setItem("portal:launched", "1")
    // Opened with the outline (/offline/launch): the launch began there, and
    // that is when the member first saw something.
    let outline: { origin: number; shell: number } | null = null
    try {
      outline = JSON.parse(sessionStorage.getItem("portal:launch") ?? "null")
    } catch {}
    const before = outline
      ? Math.max(0, Math.round(performance.timeOrigin - outline.origin))
      : 0
    const send = () => {
      const fcp = performance.getEntriesByName("first-contentful-paint")[0]
      const fonts = performance
        .getEntriesByType("resource")
        .filter(({ name }) => name.endsWith(".woff2"))
      navigator.sendBeacon(
        "/api/launch",
        JSON.stringify({
          ...(outline && { shell: outline.shell }),
          ttfb: before + Math.round(page.responseStart),
          fcp: before + Math.round(fcp?.startTime ?? 0),
          load: before + Math.round(page.loadEventEnd),
          fonts: fonts.length,
        })
      )
    }
    // loadEventEnd is set only after the load event's handlers finish.
    const later = () => setTimeout(send, 1000)
    if (document.readyState === "complete") {
      const timer = later()
      return () => clearTimeout(timer)
    }
    addEventListener("load", later, { once: true })
    return () => removeEventListener("load", later)
  }, [])
  return null
}
