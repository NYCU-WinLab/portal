"use client"

import { useRouter } from "next/navigation"
import * as React from "react"
import { toast } from "sonner"

import { wantCall } from "@/components/call-wanted"
import { declineCall, readRinging } from "@/components/call-actions"

type Ringing = Awaited<ReturnType<typeof readRinging>>[number]

// A direct-message call ringing for this member, on any portal page while
// the tab is open: a toast to answer or decline, a ring tone, and a browser
// notification when the tab is in the background and the member allowed
// them. Calls in channels never ring. A device with no portal tab
// open gets the web push for the call's message, which does not ring.
export function IncomingCall({
  signedIn,
  pulse,
}: {
  signedIn: boolean
  /** Goes up on every chat message created or changed (LiveShell's event
   * stream), and when that stream reconnects. */
  pulse: number
}) {
  const router = useRouter()
  const [ringing, setRinging] = React.useState<Ringing[]>([])

  React.useEffect(() => {
    if (!signedIn) return
    const timer = setTimeout(() => void readRinging().then(setRinging), 200)
    return () => clearTimeout(timer)
  }, [signedIn, pulse])

  const answer = React.useCallback(
    (r: Ringing) => {
      wantCall(r.id)
      router.push(`/chat/${r.channelId}?call=${r.id}`)
    },
    [router]
  )

  const shown = React.useRef(new Set<string>())
  React.useEffect(() => {
    const now = new Set(ringing.map((r) => r.id))
    for (const id of shown.current)
      if (!now.has(id)) {
        toast.dismiss(`call-${id}`)
        shown.current.delete(id)
      }
    for (const r of ringing) {
      if (shown.current.has(r.id)) continue
      shown.current.add(r.id)
      toast(`${r.from} 來電`, {
        id: `call-${r.id}`,
        description: r.note,
        duration: Infinity,
        action: {
          label: "接聽",
          onClick: () => answer(r),
        },
        cancel: {
          label: "拒接",
          onClick: () =>
            void declineCall(r.id).then(
              ({ error }) => error && toast.error(error)
            ),
        },
      })
      if (
        document.visibilityState === "hidden" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        const note = new Notification(`${r.from} 來電`, {
          // The same tag as the web push (lib/actions/push.ts), so a browser
          // that gets both shows one.
          tag: `chat:${r.channelId}`,
          ...(r.note && { body: r.note }),
        })
        note.onclick = () => {
          window.focus()
          answer(r)
        }
      }
    }
  }, [ringing, answer])

  useRingTone(ringing.length > 0)
  return null
}

/** Two short tones every 2 seconds while a call rings. A browser that holds
 * sound back until the page was touched stays silent; the toast still
 * shows. */
function useRingTone(on: boolean) {
  React.useEffect(() => {
    if (!on) return
    let context: AudioContext
    try {
      context = new AudioContext()
    } catch {
      return
    }
    const beep = (at: number, hz: number) => {
      const osc = context.createOscillator()
      const gain = context.createGain()
      osc.frequency.value = hz
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(0.15, at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35)
      osc.connect(gain).connect(context.destination)
      osc.start(at)
      osc.stop(at + 0.4)
    }
    const ring = () => {
      const t = context.currentTime
      beep(t, 880)
      beep(t + 0.45, 660)
    }
    ring()
    const timer = setInterval(ring, 2000)
    return () => {
      clearInterval(timer)
      void context.close()
    }
  }, [on])
}
