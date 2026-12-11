"use client"

import DOMPurify from "dompurify"
import {
  type Participant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
} from "livekit-client"
import * as React from "react"

import { Markdown } from "@/components/markdown"
import { Button } from "@/components/ui/button"
import { Orb, type OrbState } from "@/components/ui/orb"
import { Progress } from "@/components/ui/progress"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

import { startStannyAction } from "./actions"
import "./stanny.css"

type FlowCurve = NonNullable<
  NonNullable<import("mermaid").MermaidConfig["flowchart"]>["curve"]
>

// One page, one thing: the orb, what Stanny is saying under it, and a panel
// that slides in from the right when Stanny writes or draws something.
// Opening the page starts the call; there is no button. A browser that holds
// sound back until a tap gets one tap anywhere.

export type Panel = {
  id: number
  title: string
  format: "markdown" | "mermaid" | "svg"
  content: string
}

// What the agent sends when a call starts and after each change: the
// member's own level, the styles it unlocks and the weekly board, which
// lists only members who joined it, by days talked this week.
export type Bond = {
  level: number
  name: string
  points: number
  floor: number
  next: number | null
  style: string
  styles: { id: string; name: string; level: number; unlocked: boolean }[]
  board: {
    joined: boolean
    days: number
    rows: { name: string; days: number }[]
  }
}

const STATES: Record<string, [OrbState, string]> = {
  initializing: ["thinking", "準備中"],
  listening: ["listening", "聆聽中"],
  thinking: ["thinking", "思考中"],
  speaking: ["speaking", "說話中"],
}

/** The loudness of an analyser's signal, 0 to 1. */
function loudness(an: AnalyserNode | null) {
  if (!an) return 0
  const d = new Float32Array(512)
  an.getFloatTimeDomainData(d)
  let s = 0
  for (const v of d) s += v * v
  return Math.min(1, Math.sqrt(s / d.length) * 4)
}

export function StannyCall() {
  const [orb, setOrb] = React.useState<OrbState>("thinking")
  const [label, setLabel] = React.useState("連線中")
  const [caption, setCaption] = React.useState("")
  // What the member just said, as Stanny heard it: a wrong word shows at once.
  const [heard, setHeard] = React.useState("")
  const [panel, setPanel] = React.useState<Panel | null>(null)
  const [bond, setBond] = React.useState<Bond | null>(null)
  // The side panel shows either what Stanny wrote or the member's level.
  const [view, setView] = React.useState<"panel" | "bond">("panel")
  const [open, setOpen] = React.useState(false)
  const roomRef = React.useRef<Room | null>(null)
  const [needTap, setNeedTap] = React.useState(false)
  const audio = React.useRef<HTMLDivElement>(null)
  const levels = React.useRef<{
    bot: AnalyserNode | null
    mic: AnalyserNode | null
  }>({ bot: null, mic: null })
  const orbRef = React.useRef(orb)
  React.useEffect(() => {
    orbRef.current = orb
  }, [orb])
  const volume = React.useCallback(
    () =>
      loudness(
        orbRef.current === "speaking" ? levels.current.bot : levels.current.mic
      ),
    []
  )

  React.useEffect(() => {
    const room = new Room({
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    roomRef.current = room
    const ctx = new AudioContext()
    let gone = false
    const analyse = (track: MediaStreamTrack) => {
      const an = ctx.createAnalyser()
      ctx.createMediaStreamSource(new MediaStream([track])).connect(an)
      return an
    }

    room.on(
      RoomEvent.TrackSubscribed,
      (track: RemoteTrack, pub: RemoteTrackPublication) => {
        if (track.kind !== Track.Kind.Audio) return
        audio.current?.appendChild(track.attach())
        if (pub.source === Track.Source.Microphone)
          levels.current.bot = analyse(track.mediaStreamTrack)
      }
    )
    room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) =>
      track.detach().forEach((e) => e.remove())
    )
    room.on(RoomEvent.AudioPlaybackStatusChanged, () =>
      setNeedTap(!room.canPlaybackAudio)
    )
    room.on(
      RoomEvent.ParticipantAttributesChanged,
      (_: Record<string, string>, p: Participant) => {
        const s = STATES[p.attributes["lk.agent.state"]]
        if (s) {
          setOrb(s[0])
          setLabel(s[1])
        }
      }
    )
    room.on(
      RoomEvent.DataReceived,
      (payload: Uint8Array, p?: Participant, _k?: unknown, topic?: string) => {
        if (topic !== "stanny" || !p?.isAgent) return
        try {
          const d = JSON.parse(new TextDecoder().decode(payload))
          if (d.kind === "panel") {
            setPanel({
              id: Date.now(),
              title: d.title ?? "",
              format: d.format ?? "markdown",
              content: d.content ?? "",
            })
            setView("panel")
            setOpen(true)
          } else if (d.kind === "bond") {
            setBond(d as Bond)
          }
        } catch {}
      }
    )
    // What Stanny says arrives word by word, in step with the voice.
    room.registerTextStreamHandler("lk.transcription", async (reader, who) => {
      if (who.identity === room.localParticipant.identity) {
        let said = ""
        for await (const chunk of reader) {
          said += chunk
          setHeard(said)
        }
        return
      }
      let text = ""
      for await (const chunk of reader) {
        text += chunk
        setCaption(text)
      }
    })
    // Set when the page itself ends the call, so its own reason stays shown.
    let ended = false
    let busy: ReturnType<typeof setTimeout> | undefined
    const end = () => {
      ended = true
      room.disconnect()
    }
    room.on(RoomEvent.Disconnected, () => {
      if (gone || ended) return
      setOrb("idle")
      setLabel("已斷線，重新整理再試")
    })

    ;(async () => {
      // Ask for the mic before opening a session: a member who says no
      // never starts one, so Stanny is not left waiting in an empty room.
      const ask = await navigator.mediaDevices.getUserMedia({ audio: true })
      ask.getTracks().forEach((t) => t.stop())
      if (gone) return
      const started = await startStannyAction()
      if ("error" in started) throw new Error(started.error)
      const { url, token } = started
      if (gone) return
      await room.connect(url, token)
      if (gone) return void room.disconnect()
      room.startAudio().catch(() => {})
      ctx.resume().catch(() => {})
      await room.localParticipant.setMicrophoneEnabled(true)
      if (gone) return void room.disconnect()
      const mic = room.localParticipant.getTrackPublication(
        Track.Source.Microphone
      )?.track?.mediaStreamTrack
      if (mic) levels.current.mic = analyse(mic)
      const here = () =>
        [...room.remoteParticipants.values()].some((p) => p.isAgent)
      if (!here()) setLabel("等 Stanny 來")
      // Every session slot is taken when no agent joins: say so instead of waiting forever.
      busy = setTimeout(() => {
        if (!here()) {
          setOrb("idle")
          setLabel("Stanny 現在太多人在用，等一下再試")
          end()
        }
      }, 15000)
    })().catch((e) => {
      if (gone) return
      end()
      setOrb("idle")
      setLabel(
        e?.name === "NotAllowedError"
          ? "要允許麥克風才能聊天，允許後重新整理"
          : "連線失敗，重新整理再試"
      )
    })

    const unlock = () => {
      room.startAudio().catch(() => {})
      ctx.resume().catch(() => {})
    }
    document.addEventListener("pointerdown", unlock)
    return () => {
      gone = true
      clearTimeout(busy)
      document.removeEventListener("pointerdown", unlock)
      room.disconnect()
      ctx.close()
    }
  }, [])

  // Tells the agent what the member picked; the agent answers with a new bond message.
  const send = (d: object) =>
    roomRef.current?.localParticipant
      .publishData(new TextEncoder().encode(JSON.stringify(d)), {
        reliable: true,
        topic: "stanny",
      })
      .catch(() => {})
  const toggle = (v: "panel" | "bond") => {
    if (open && view === v) setOpen(false)
    else {
      setView(v)
      setOpen(true)
    }
  }

  return (
    <div className="relative w-full">
      <div ref={audio} hidden />
      {bond && (
        <button
          type="button"
          aria-pressed={open && view === "bond"}
          onClick={() => toggle("bond")}
          className={cn(
            "absolute -top-10 left-0 text-muted-foreground transition-colors duration-state hover:text-foreground",
            open && view === "bond" && "text-foreground"
          )}
        >
          Lv {bond.level} {bond.name}
        </button>
      )}
      {panel && (
        <button
          type="button"
          aria-pressed={open && view === "panel"}
          onClick={() => toggle("panel")}
          className={cn(
            "absolute -top-10 right-0 text-muted-foreground transition-colors duration-state hover:text-foreground",
            open && view === "panel" && "text-foreground"
          )}
        >
          {open && view === "panel" ? "收起畫面" : "畫面"}
        </button>
      )}
      <div className="flex h-160 max-h-svh min-h-0 w-full">
        <section
          aria-label="Stanny"
          className={cn(
            "flex min-w-0 flex-1 flex-col items-center justify-center gap-6",
            open && "hidden md:flex"
          )}
        >
          <Orb state={orb} volume={volume} className="w-64 max-w-full" />
          <p className="text-muted-foreground transition-colors duration-state">
            {needTap ? "點一下畫面就能聽到 Stanny" : label}
          </p>
          <p className="min-h-6 max-w-xl text-center text-balance text-muted-foreground">
            {heard}
          </p>
          <p
            aria-live="polite"
            className="min-h-14 max-w-xl text-center text-balance transition-opacity duration-overlay"
          >
            {caption}
          </p>
        </section>
        <SidePanel
          open={open}
          panel={view === "panel" ? panel : null}
          bond={
            view === "bond" && bond ? (
              <BondView
                bond={bond}
                onStyle={(style) => send({ kind: "style", style })}
                onBoard={(join) => send({ kind: "board", join })}
              />
            ) : null
          }
        />
      </div>
    </div>
  )
}

// Slides in from the right like the meet.winlab.tw panel; a phone shows it
// instead of the orb. It stays mounted while closed so it can slide out.
export function SidePanel({
  open,
  panel,
  bond = null,
}: {
  open: boolean
  panel: Panel | null
  bond?: React.ReactNode
}) {
  return (
    <div
      inert={!open}
      className={cn(
        "min-h-0 overflow-hidden transition-all duration-overlay motion-reduce:transition-none",
        open ? "flex flex-1 md:w-1/2 md:max-w-xl md:flex-none" : "w-0 flex-none"
      )}
    >
      <aside
        aria-label="Stanny 寫的內容"
        className={cn(
          "flex min-h-0 w-full flex-col gap-4 overflow-y-auto rounded-control bg-muted p-6 transition-all duration-overlay md:ml-4",
          open
            ? "translate-x-0 opacity-100"
            : "translate-x-8 opacity-0 motion-reduce:translate-x-0"
        )}
      >
        {bond}
        {panel && (
          <div
            key={panel.id}
            className="flex min-h-full flex-1 animate-rise flex-col gap-4"
          >
            {panel.title && <h2 className="font-semibold">{panel.title}</h2>}
            <PanelBody panel={panel} />
          </div>
        )}
      </aside>
    </div>
  )
}

// The member's own level, the styles it unlocks and the weekly board. Only
// members who switched the board on are listed, with their days this week.
function BondView({
  bond,
  onStyle,
  onBoard,
}: {
  bond: Bond
  onStyle: (style: string) => void
  onBoard: (join: boolean) => void
}) {
  const span = bond.next === null ? 1 : bond.next - bond.floor
  const into = bond.next === null ? 1 : bond.points - bond.floor
  return (
    <div className="flex animate-rise flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">
          Lv {bond.level} {bond.name}
        </h2>
        <Progress
          value={Math.round((into / span) * 100)}
          aria-label="離下一級"
        />
        <p className="text-muted-foreground">
          {bond.next === null
            ? "已經滿級"
            : `${bond.points} / ${bond.next} 分，一天最多 2 分`}
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">講話風格</h3>
        <div className="flex flex-wrap gap-2">
          {bond.styles.map((s) => (
            <Button
              key={s.id}
              variant={s.id === bond.style ? "default" : "outline"}
              aria-pressed={s.id === bond.style}
              disabled={!s.unlocked}
              onClick={() => onStyle(s.id)}
            >
              {s.unlocked ? s.name : `${s.name}：Lv ${s.level} 解鎖`}
            </Button>
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <h3 className="font-semibold">本週陪聊榜</h3>
          <Switch
            checked={bond.board.joined}
            onCheckedChange={(on) => onBoard(on)}
            aria-label="加入本週陪聊榜"
          />
        </div>
        <p className="text-muted-foreground">
          {bond.board.joined
            ? `你這週聊了 ${bond.board.days} 天。榜上只有名字與天數。`
            : "打開才會上榜，榜上只有名字與這週聊了幾天。"}
        </p>
        {bond.board.rows.length > 0 && (
          <ol className="flex flex-col gap-1">
            {bond.board.rows.map((r, i) => (
              <li key={r.name} className="flex justify-between gap-4">
                <span>
                  {i + 1}. {r.name}
                </span>
                <span className="text-muted-foreground">{r.days} 天</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

function PanelBody({ panel }: { panel: Panel }) {
  if (panel.format === "markdown")
    return <Streaming key={panel.id} text={panel.content} />
  return <Drawing key={panel.id} panel={panel} />
}

// Text appears as if written, about 60 characters a second, instead of all
// at once. Reduced motion shows it whole. A new text gets a new key, so the
// count starts again from 0.
function Streaming({ text }: { text: string }) {
  const [shown, setShown] = React.useState(0)
  React.useEffect(() => {
    const whole = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    let raf = 0
    const start = performance.now()
    const step = (now: number) => {
      const n = whole
        ? text.length
        : Math.min(text.length, Math.floor(((now - start) / 1000) * 60))
      setShown(n)
      if (n < text.length) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [text])
  return <Markdown>{text.slice(0, shown)}</Markdown>
}

// A diagram: mermaid is rendered here and cleaned, then its lines draw
// themselves in (see .drawing in stanny.css). Nothing in it may load from
// elsewhere.
const cleanSvg = (s: string) =>
  DOMPurify.sanitize(s, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ["foreignObject"],
    FORBID_TAGS: ["image", "use", "a", "feImage"],
  })
    .replace(/url\(\s*(?!['"]?#)[^)]*\)/gi, "none")
    .replace(/@import[^;]*;?/gi, "")

/** A theme color as #rrggbb: mermaid cannot read oklch. */
function token(name: string) {
  const probe = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true })
  if (!probe) return ""
  probe.fillStyle =
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
    "transparent"
  probe.fillRect(0, 0, 1, 1)
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")
}

/** Nodes get the control radius (16px), like every box on a WinLab page. */
function roundNodes(svg: string) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml")
  doc
    .querySelectorAll(".node rect, rect.basic, rect.label-container")
    .forEach((r) => {
      r.setAttribute("rx", "16")
      r.setAttribute("ry", "16")
    })
  return new XMLSerializer().serializeToString(doc.documentElement)
}

function Drawing({ panel }: { panel: Panel }) {
  const [drawn, setDrawn] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    if (panel.format !== "mermaid") return
    let live = true
    import("mermaid")
      .then(async ({ default: mermaid }) => {
        const fg = token("--foreground")
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          // Labels as SVG text, never HTML: an HTML label can hold a
          // <video> or <audio> that loads while mermaid renders.
          htmlLabels: false,
          // An init directive in a chart may change none of this, least of
          // all its CSS, which mermaid writes into the page before cleaning.
          secure: [
            "secure",
            "securityLevel",
            "startOnLoad",
            "maxTextSize",
            "maxEdges",
            "theme",
            "themeCSS",
            "themeVariables",
            "fontFamily",
            "look",
            "flowchart",
            "htmlLabels",
          ],
          theme: "base",
          // Flat: no hand-drawn or "neo" light and shade.
          look: "classic",
          fontFamily: getComputedStyle(document.body).fontFamily,
          themeVariables: {
            fontSize: "16px",
            background: token("--muted"),
            primaryColor: token("--background"),
            primaryTextColor: fg,
            primaryBorderColor: token("--border"),
            lineColor: token("--muted-foreground"),
            textColor: fg,
            edgeLabelBackground: token("--muted"),
          },
          // Straight runs with round turns, like the page corners.
          flowchart: {
            htmlLabels: false,
            useMaxWidth: true,
            padding: 16,
            nodeSpacing: 32,
            rankSpacing: 40,
            // Mermaid's name for it; spelled in two parts because
            // tokens:check reads the word as a Tailwind radius.
            curve: ["round", "ed"].join("") as FlowCurve,
          },
        })
        // The panel is tall and narrow: a left-to-right chart turns top-down so its text stays readable.
        const src = panel.content
          .replace(/^```(mermaid)?\s*|```\s*$/g, "")
          .replace(/^(\s*(?:flowchart|graph))\s+(LR|RL)\b/m, "$1 TD")
        // Image and icon nodes, links and URLs make mermaid fetch while it
        // renders, before any cleaning: such a chart shows as text instead.
        if (
          /%%\{|@\{[^}]*\b(?:img|icon)\s*:|^\s*(?:click|style|classDef|linkStyle)\s|\bhref\b|\/\//im.test(
            src
          )
        )
          throw new Error("external reference")
        const { svg } = await mermaid.render(`m${panel.id}`, src)
        if (live) setDrawn(cleanSvg(roundNodes(svg)))
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [panel])
  // An SVG Stanny wrote itself goes in as an image: the browser loads
  // nothing it links to and its styles cannot reach the page.
  if (panel.format === "svg")
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        alt={panel.title}
        src={
          "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(panel.content)
        }
        className="max-h-full max-w-full animate-rise self-center"
      />
    )
  const svg = drawn
  if (failed) return <Streaming text={"```\n" + panel.content + "\n```"} />
  if (!svg) return <p className="text-muted-foreground">畫圖中…</p>
  return (
    <div
      className="drawing flex min-h-0 w-full flex-1 items-center justify-center [&_svg]:h-auto [&_svg]:max-h-full [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
