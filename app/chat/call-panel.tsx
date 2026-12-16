"use client"

import {
  LiveKitRoom,
  RoomAudioRenderer,
  useAudioPlayback,
  useConnectionQualityIndicator,
  useConnectionState,
  useIsMuted,
  useIsSpeaking,
  useLocalParticipant,
  useRemoteParticipants,
  useRoomContext,
  useRoomInfo,
  useTracks,
  useTrackToggle,
  VideoTrack,
  type TrackReferenceOrPlaceholder,
} from "@livekit/components-react"
import {
  ConnectionQuality,
  ConnectionState,
  ParticipantKind,
  type Room,
  RoomEvent,
  Track,
  type RoomOptions,
} from "livekit-client"
import {
  CircleDotIcon,
  CircleStopIcon,
  EllipsisIcon,
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  UserMinusIcon,
  UserPlusIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react"
import { useRouter } from "next/navigation"
import * as React from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"

import {
  CallControl,
  CallControls,
  CallGrid,
  CallLeave,
  CallMicLevel,
  CallTile,
  callVideoClass,
} from "@/components/call"
import { takeWanted } from "@/components/call-wanted"
import { useHold } from "@/components/new-version"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { TooltipProvider } from "@/components/ui/tooltip"

import { floatingClassName } from "@/lib/floating"
import { cn } from "@/lib/utils"

import {
  callTokenAction,
  endCallAction,
  recordCallAction,
  stannyInCallAction,
} from "./actions"

// A call inside chat (issue 526): the people in it, and microphone, camera,
// screen share and leave. Media goes from the browser to LiveKit directly.
// It starts with the microphone on and the camera off: sound costs the
// lab's LiveKit machine almost nothing, cameras are what fills it.

// Each video is received at the size its tile shows, and layers nobody
// watches are not sent.
const OPTIONS: RoomOptions = { adaptiveStream: true, dynacast: true }

/** Must match CAMERA_LIMIT_TOPIC in lib/livekit.ts (server only). */
const CAMERA_LIMIT_TOPIC = "call.camera_limit"

type Call = {
  id: string
  channelId: string
  url: string
  token: string
  maxCameras: number
  /** The member started this call, so they may record it. */
  canRecord: boolean
  /** Set for the one calling in a direct message: nobody in after this long
   * ends the call as missed, whatever chat page they are on by then. */
  ringSeconds?: number
  devices: Devices
}

type Devices = { mic: boolean; camera: boolean }

// A page in a call can be loaded again without the member asking: after a
// deploy, or when the network changed, Next.js answers the next refresh with
// a full page load. The call is written down as the page goes, and the page
// that comes back within a minute goes back in with the same microphone and
// camera. Per tab, and read once.
const KEPT = "chat-call"
const KEPT_MS = 60_000
type Kept = { id: string; channelId: string; devices: Devices; at: number }

const keepCall = (kept: Kept) => {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify(kept))
  } catch {
    // Storage is off: the page comes back with the join button.
  }
}
const takeKept = (): Kept | null => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Kept
    sessionStorage.removeItem(KEPT)
    return kept && Date.now() - kept.at < KEPT_MS ? kept : null
  } catch {
    return null
  }
}

/** Where the open page shows the call. */
type Slot = { element: HTMLElement; callId: string }

const CallContext = React.createContext<{
  current: Call | null
  join: (
    callId: string,
    channelId: string,
    ringSeconds?: number
  ) => Promise<string | null>
  setSlot: (slot: Slot | null) => void
} | null>(null)

/**
 * Holds the member's call for every chat page (app/chat/layout.tsx), so
 * opening a reply, the members or another channel does not hang up. The
 * page with ?call= shows it in its pane (CallSlot); any other chat page
 * shows a small bar that leads back.
 */
export function CallProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [current, setCurrent] = React.useState<Call | null>(null)
  const [slot, setSlot] = React.useState<Slot | null>(null)
  useHold(current !== null, "call")

  const join = React.useCallback(
    async (
      callId: string,
      channelId: string,
      ringSeconds?: number,
      devices: Devices = { mic: true, camera: false }
    ) => {
      const { result, error } = await callTokenAction(callId)
      if (!result) return error ?? "加入不了通話"
      setCurrent({
        id: callId,
        channelId,
        url: result.url,
        token: result.token,
        maxCameras: result.max_cameras,
        canRecord: result.can_record,
        ringSeconds,
        devices,
      })
      return null
    },
    []
  )

  const devices = React.useRef<Devices>({ mic: true, camera: false })
  const onDevices = React.useCallback((now: Devices) => {
    devices.current = now
  }, [])
  const resume = React.useCallback(() => {
    const kept = takeKept()
    // An error means the call ended meanwhile: nothing to go back to.
    if (kept) void join(kept.id, kept.channelId, undefined, kept.devices)
  }, [join])
  React.useEffect(() => {
    const timer = setTimeout(resume, 0)
    return () => clearTimeout(timer)
  }, [resume])

  const going = React.useRef(false)
  React.useEffect(() => {
    if (!current) return
    const onGo = () => {
      if (going.current) return
      going.current = true
      keepCall({
        id: current.id,
        channelId: current.channelId,
        devices: devices.current,
        at: Date.now(),
      })
    }
    // Before LiveKit's own listeners, which hang up.
    window.addEventListener("beforeunload", onGo, { capture: true })
    window.addEventListener("pagehide", onGo, { capture: true })
    return () => {
      window.removeEventListener("beforeunload", onGo, { capture: true })
      window.removeEventListener("pagehide", onGo, { capture: true })
    }
  }, [current])

  const left = React.useCallback(() => {
    // The page is going, not the member. One that stays after all (the
    // address was a download) goes back in.
    if (going.current) {
      setTimeout(() => {
        going.current = false
        setCurrent(null)
        resume()
      }, 2000)
      return
    }
    const at = new URL(window.location.href)
    if (at.searchParams.has("call"))
      router.replace(at.pathname, { scroll: false })
    setCurrent(null)
  }, [router, resume])

  const value = React.useMemo(
    () => ({ current, join, setSlot }),
    [current, join]
  )
  const here = slot && slot.callId === current?.id ? slot : null
  return (
    <CallContext.Provider value={value}>
      {children}
      {current && (
        <LiveKitRoom
          // Another call: leave this one and connect anew.
          key={current.id}
          serverUrl={current.url}
          token={current.token}
          connect
          audio={current.devices.mic}
          video={current.devices.camera}
          options={OPTIONS}
          onDisconnected={left}
          onError={(e) => toast.error(e.message)}
          onMediaDeviceFailure={(failure) => {
            if (failure) toast.error("開不了鏡頭或麥克風，請檢查瀏覽器權限")
          }}
          className="contents"
        >
          <RoomAudioRenderer />
          <DeviceWatch onChange={onDevices} />
          {here ? (
            createPortal(
              <>
                <Stage />
                <Bar call={current} />
              </>,
              here.element
            )
          ) : (
            <Elsewhere call={current} />
          )}
          {current.ringSeconds && (
            <RingOut callId={current.id} seconds={current.ringSeconds} />
          )}
        </LiveKitRoom>
      )}
    </CallContext.Provider>
  )
}

/** Tells what is on now, to go back in the same way. */
function DeviceWatch({ onChange }: { onChange: (now: Devices) => void }) {
  const connected = useConnectionState() === ConnectionState.Connected
  const { isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant()
  React.useEffect(() => {
    if (connected)
      onChange({ mic: isMicrophoneEnabled, camera: isCameraEnabled })
  }, [connected, isMicrophoneEnabled, isCameraEnabled, onChange])
  return null
}

/** Whether the call is being recorded. Portal marks the room before a
 * recorder comes in and stops any recording without the mark; LiveKit's own
 * flag stays on for 20 seconds after the recording stopped. */
function useRecording() {
  const { metadata } = useRoomInfo()
  return !!metadata?.includes('"recording":true')
}

/** Everyone in the call sees this, wherever the call shows. */
function RecordingBadge() {
  return (
    <Badge variant="destructive" role="status" className="self-center">
      <CircleDotIcon />
      錄影中
    </Badge>
  )
}

/** The other people in the call, without Stanny. */
const others = (room: Room) =>
  [...room.remoteParticipants.values()].filter(
    (p) => p.kind !== ParticipantKind.AGENT
  )

/** The call while another chat page is open. */
function Elsewhere({ call }: { call: Call }) {
  const router = useRouter()
  const hangUp = useHangUp(call)
  const recording = useRecording()
  return (
    <TooltipProvider>
      <div
        className={cn(
          floatingClassName,
          "fixed bottom-edge left-1/2 z-50 mb-16 flex -translate-x-1/2 items-center gap-1"
        )}
      >
        {recording && <RecordingBadge />}
        <Button
          variant="ghost"
          onClick={() =>
            router.push(`/chat/${call.channelId}?call=${call.id}`, {
              scroll: false,
            })
          }
        >
          回到通話
        </Button>
        <CallLeave onClick={hangUp} />
      </div>
    </TooltipProvider>
  )
}

/** The call's place in the page's pane. */
export function CallSlot({
  callId,
  channelId,
  ringSeconds,
}: {
  callId: string
  channelId: string
  /** Set for the one calling in a direct message while nobody answered:
   * after this long the call ends as missed. */
  ringSeconds?: number
}) {
  const context = React.useContext(CallContext)
  if (!context) throw new Error("CallSlot needs CallProvider")
  const { current, join, setSlot } = context
  const [element, setElement] = React.useState<HTMLDivElement | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, start] = React.useTransition()
  const inIt = current?.id === callId

  React.useEffect(() => {
    if (!element) return
    setSlot({ element, callId })
    return () => setSlot(null)
  }, [element, callId, setSlot])

  const enter = React.useCallback(
    () =>
      start(async () => setError(await join(callId, channelId, ringSeconds))),
    [join, callId, channelId, ringSeconds]
  )
  React.useEffect(() => {
    if (takeWanted(callId)) enter()
  }, [callId, enter])

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-4 pb-edge"
      ref={setElement}
    >
      {!inIt && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          {error && <p className="text-muted-foreground">{error}</p>}
          <Button disabled={pending} onClick={enter}>
            {pending ? "連線中…" : "加入通話"}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Leaves the call. The caller of a direct message with nobody else in it
 * ends it as well: the other person's devices stop ringing now, whether or
 * not LiveKit's webhook reaches portal. */
function useHangUp(call: Call) {
  const room = useRoomContext()
  return () => {
    if (call.ringSeconds && others(room).length === 0)
      void endCallAction(call.id)
    void room.disconnect()
  }
}

/** Ends an unanswered direct-message call once it has rung long enough. */
function RingOut({ callId, seconds }: { callId: string; seconds: number }) {
  const room = useRoomContext()
  React.useEffect(() => {
    let answered = others(room).length > 0
    const onJoin = () => {
      answered ||= others(room).length > 0
    }
    room.on(RoomEvent.ParticipantConnected, onJoin)
    const timer = setTimeout(() => {
      if (answered || others(room).length > 0) return
      toast("沒有人接聽")
      void endCallAction(callId)
    }, seconds * 1000)
    return () => {
      clearTimeout(timer)
      room.off(RoomEvent.ParticipantConnected, onJoin)
    }
  }, [room, callId, seconds])
  return null
}

const keyOf = (t: TrackReferenceOrPlaceholder) =>
  `${t.participant.identity}:${t.source}`

function Stage() {
  const state = useConnectionState()
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false }
  )
  const share = tracks.find((t) => t.source === Track.Source.ScreenShare)
  const people = tracks.filter((t) => t !== share)
  const recording = useRecording()
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {state === ConnectionState.Reconnecting && (
        <p role="status" className="text-center text-muted-foreground">
          重新連線中
        </p>
      )}
      {recording && <RecordingBadge />}
      {/* A shared screen takes the larger half, whole; people sit under it. */}
      {share && (
        <Tile key={keyOf(share)} trackRef={share} className="min-h-0 flex-2" />
      )}
      {/* The pane is narrow and tall however wide the window is; a full call
          scrolls instead of shrinking faces away. */}
      <CallGrid
        count={people.length}
        className={cn(
          "auto-rows-auto overflow-y-auto",
          people.length > 2 ? "landscape:grid-cols-2" : "landscape:grid-cols-1"
        )}
      >
        {people.map((t) => (
          <Tile key={keyOf(t)} trackRef={t} className="min-h-32" />
        ))}
      </CallGrid>
    </div>
  )
}

function Tile({
  trackRef,
  className,
}: {
  trackRef: TrackReferenceOrPlaceholder
  className?: string
}) {
  const { participant } = trackRef
  const screen = trackRef.source === Track.Source.ScreenShare
  const speaking = useIsSpeaking(participant)
  const micOff = useIsMuted({ source: Track.Source.Microphone, participant })
  const { quality } = useConnectionQualityIndicator({ participant })
  const publication = trackRef.publication
  const on = !!publication?.track && !publication.isMuted
  return (
    <CallTile
      name={participant.name || "成員"}
      screen={screen}
      speaking={speaking}
      micOff={micOff}
      weak={
        quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost
      }
      className={className}
      video={
        on && publication ? (
          <VideoTrack
            trackRef={{ participant, publication, source: trackRef.source }}
            className={callVideoClass({
              screen,
              mirrored: participant.isLocal,
            })}
          />
        ) : undefined
      }
    />
  )
}

function Bar({ call }: { call: Call }) {
  const { maxCameras } = call
  const room = useRoomContext()
  const hangUp = useHangUp(call)
  const {
    isMicrophoneEnabled,
    isCameraEnabled,
    isScreenShareEnabled,
    microphoneTrack,
  } = useLocalParticipant()
  const mic = useTrackToggle({ source: Track.Source.Microphone })
  const [cameraPending, startCamera] = React.useTransition()
  const screen = useTrackToggle({
    source: Track.Source.ScreenShare,
    captureOptions: { audio: true },
  })
  const cameras = useTracks([Track.Source.Camera], {
    onlySubscribed: false,
  }).filter((t) => !t.publication.isMuted).length
  const full = !isCameraEnabled && cameras >= maxCameras
  const toggleCamera = () =>
    startCamera(async () => {
      const me = room.localParticipant
      const on = me.getTrackPublication(Track.Source.Camera)?.track
      // Off takes the camera out of the call, not only mutes it: a muted
      // one still holds a place in the limit on the server.
      if (isCameraEnabled && on) await me.unpublishTrack(on, true)
      else if (full) sayFull()
      else
        await me.setCameraEnabled(true).catch(() => {
          // Refused: the server still holds back this camera. Anything else
          // is the device, which onMediaDeviceFailure tells about.
          if (me.permissions?.canPublishSources.length) sayFull()
        })
    })
  // Said above the controls: a toast would cover them.
  const [notice, setNotice] = React.useState<{ text: string } | null>(null)
  const say = React.useCallback(
    (text: string) => setNotice({ text }),
    [setNotice]
  )
  const sayFull = React.useCallback(
    () => say(`同時最多 ${maxCameras} 個鏡頭，等有人關掉再開`),
    [say, maxCameras]
  )
  // A page that came back by itself may not play sound before a press.
  const { canPlayAudio, startAudio } = useAudioPlayback(room)
  React.useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  // The server takes back a camera over the limit (two pressed at once, or
  // a changed page) and says so on a data topic.
  React.useEffect(() => {
    const onData = (
      _data: Uint8Array,
      from: unknown,
      _kind: unknown,
      topic?: string
    ) => {
      // Only the server sends without a participant.
      if (topic !== CAMERA_LIMIT_TOPIC || from) return
      void room.localParticipant.setCameraEnabled(false)
      sayFull()
    }
    room.on(RoomEvent.DataReceived, onData)
    return () => {
      room.off(RoomEvent.DataReceived, onData)
    }
  }, [room, sayFull])

  return (
    <TooltipProvider>
      {notice && (
        <p role="status" className="text-center text-muted-foreground">
          {notice.text}
        </p>
      )}
      {!canPlayAudio && (
        <Button className="self-center" onClick={() => void startAudio()}>
          開啟聲音
        </Button>
      )}
      <CallControls className="shrink-0 pb-2 md:justify-center">
        <span className="relative">
          <CallControl
            label={isMicrophoneEnabled ? "關麥克風" : "開麥克風"}
            variant="alert"
            pressed={isMicrophoneEnabled}
            pending={mic.pending}
            onClick={() => void mic.toggle()}
            offIcon={<MicOffIcon />}
          >
            <MicIcon />
          </CallControl>
          <CallMicLevel
            track={
              isMicrophoneEnabled
                ? microphoneTrack?.track?.mediaStreamTrack
                : undefined
            }
          />
        </span>
        <CallControl
          label={isCameraEnabled ? "關鏡頭" : "開鏡頭"}
          variant="alert"
          pressed={isCameraEnabled}
          pending={cameraPending}
          onClick={toggleCamera}
          offIcon={<VideoOffIcon />}
        >
          <VideoIcon />
        </CallControl>
        {/* A phone's browser cannot share its screen. */}
        <span className="contents max-md:hidden">
          <CallControl
            label={isScreenShareEnabled ? "停止分享螢幕" : "分享螢幕"}
            pressed={isScreenShareEnabled}
            pending={screen.pending}
            onClick={() => void screen.toggle()}
          >
            <MonitorUpIcon />
          </CallControl>
        </span>
        <More call={call} say={say} />
        <CallLeave onClick={hangUp} />
      </CallControls>
    </TooltipProvider>
  )
}

/** Seconds Stanny may take to come in before it counts as busy. */
const STANNY_SECONDS = 20

/** What a call needs less often: recording it, and Stanny. */
function More({ call, say }: { call: Call; say: (text: string) => void }) {
  const recording = useRecording()
  // A recording may end with nobody here pressing stop: a meeting needed
  // the recorder.
  const was = React.useRef(recording)
  React.useEffect(() => {
    if (was.current && !recording) say("錄影已停止，通話結束後在通話卡片上看")
    was.current = recording
  }, [recording, say])
  const stanny = useRemoteParticipants().some(
    (p) => p.kind === ParticipantKind.AGENT
  )
  const [pending, start] = React.useTransition()
  const [asked, setAsked] = React.useState(false)
  if (asked && stanny) setAsked(false)
  React.useEffect(() => {
    if (!asked) return
    const timer = setTimeout(() => {
      setAsked(false)
      say("小昱宏現在沒空加入，等一下再試")
    }, STANNY_SECONDS * 1000)
    return () => clearTimeout(timer)
  }, [asked, say])

  const record = () =>
    start(async () => {
      const { error } = await recordCallAction(call.id, !recording)
      if (error) say(error)
    })
  const invite = () =>
    start(async () => {
      const { error } = await stannyInCallAction(call.id, !stanny)
      if (error) say(error)
      else if (!stanny) {
        setAsked(true)
        say("小昱宏加入中，連叫兩次名字它就會回答")
      }
    })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-10"
            aria-label="更多"
          />
        }
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top">
        {/* Only the starter turns it on; anyone in the call may stop it. */}
        {(call.canRecord || recording) && (
          <DropdownMenuItem disabled={pending} onClick={record}>
            {recording ? <CircleStopIcon /> : <CircleDotIcon />}
            {recording ? "停止錄影" : "開始錄影"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={pending || asked} onClick={invite}>
          {stanny ? <UserMinusIcon /> : <UserPlusIcon />}
          {stanny ? "請小昱宏離開" : "請小昱宏加入"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
