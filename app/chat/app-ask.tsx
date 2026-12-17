"use client"

import * as React from "react"

import { Button, buttonVariants } from "@/components/ui/button"

const CLOSED = "portal:app-ask"

const noChange = () => () => {}

// Points an iPhone at the WinLab app, above the conversation list, until it
// is closed on that device. installed: the member already has the app on a
// phone (it registered for pushes), so the button opens it on the same
// conversation; otherwise it leads to installing it.
export function AppAsk({
  installUrl,
  openUrl,
  installed,
}: {
  installUrl: string
  openUrl: string
  installed: boolean
}) {
  const show = React.useSyncExternalStore(
    noChange,
    () => /iPhone/.test(navigator.userAgent) && !localStorage.getItem(CLOSED),
    () => false
  )
  const [closed, setClosed] = React.useState(false)
  if (!show || closed) return null

  const close = () => {
    localStorage.setItem(CLOSED, "1")
    setClosed(true)
  }

  return (
    <section
      aria-label="iPhone app"
      className="flex flex-col gap-3 border-b border-border px-3 pb-4"
    >
      <p>{installed ? "用 WinLab app 打開？" : "WinLab 有 iPhone app 了"}</p>
      <div className="flex gap-2 *:flex-1">
        <Button variant="outline" onClick={close}>
          不用
        </Button>
        <a href={installed ? openUrl : installUrl} className={buttonVariants()}>
          {installed ? "打開" : "安裝"}
        </a>
      </div>
    </section>
  )
}
