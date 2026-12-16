"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"
import { pushHelp } from "@/lib/push-help"
import { pushSupported } from "@/lib/push-subscription"

import { turnOnPush } from "../inbox/turn-on-push"

const CLOSED = "portal:push-ask-closed"

const noChange = () => () => {}

// Asks once per device whether to notify it, above the conversation list
// (issue 665). Only where a push can arrive and the browser was never asked:
// Safari on an iPhone has no push outside the home-screen app, so there this
// stays away and the install hint speaks. The switch is on the settings page.
export function PushAsk({ publicKey }: { publicKey: string }) {
  // Only the browser knows; the server's page goes without.
  const unasked = React.useSyncExternalStore(
    noChange,
    () =>
      pushSupported() &&
      Notification.permission === "default" &&
      !localStorage.getItem(CLOSED),
    () => false
  )
  const [state, setState] = React.useState<
    "ask" | "busy" | "failed" | "denied" | "closed"
  >("ask")

  // After a press the browser may have been asked, and this still has to say
  // that it is working, offer another try, or say where to allow it.
  if (state === "closed" || (state === "ask" && !unasked)) return null

  const close = () => {
    localStorage.setItem(CLOSED, "1")
    setState("closed")
  }

  async function turnOn() {
    setState("busy")
    const result = await turnOnPush(publicKey)
    setState(typeof result === "object" ? "closed" : result)
  }

  return (
    <section
      aria-label="通知"
      className="flex flex-col gap-3 border-b border-border px-3 pb-4"
    >
      {state === "denied" ? (
        <>
          <p role="alert">{pushHelp()}，再到 Chat 的「設定」打開通知</p>
          <Button variant="outline" onClick={close}>
            知道了
          </Button>
        </>
      ) : (
        <>
          {/* The question being asked, in the wording approved in issue 518:
              without the first half nobody knows which notifications. */}
          <p>
            有人傳私訊或 @ 你時，
            <span className="inline-block">通知這台裝置？</span>
          </p>
          <div className="flex gap-2 *:flex-1">
            <Button
              variant="outline"
              disabled={state === "busy"}
              onClick={close}
            >
              不用
            </Button>
            <Button disabled={state === "busy"} onClick={() => void turnOn()}>
              {state === "busy" ? "開啟中…" : "開啟"}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
