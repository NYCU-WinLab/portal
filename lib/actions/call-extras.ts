import { and, eq, isNotNull, isNull } from "drizzle-orm"
import { z } from "zod"

import { cardChanged, endRecording } from "@/lib/actions/call-cards"
import { callId, callImIn, callOfMine } from "@/lib/actions/calls"
import { defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { chatCalls, user } from "@/lib/db/schema"
import { dismissStanny, inviteStanny, markRecording } from "@/lib/livekit"
import {
  meetAction,
  meetConfigured,
  meetRecordingFile,
  MeetRefused,
} from "@/lib/meet"

// Recording a chat call and bringing Stanny into it (issue 623), both off
// until someone in the call asks. Meet's recorders, uploader, transcripts
// and summary service do the work; meet shows a call's recording to nobody,
// and the actions here give it to the members of the call's channel.

export const startCallRecording = defineAction({
  name: "start_call_recording",
  title: "開始錄影",
  description:
    "Starts recording a call the member started and is in now: video, transcript and a summary, for the members of that channel or direct message only (get_call_recordings). Everyone in the call sees that it records. Refused while meet's meetings need every recorder; a meeting that needs it later ends the recording, which is kept. It stops by itself when the last person leaves.",
  kind: "mutation",
  live: true,
  idempotent: true,
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    const { call, channel } = await callImIn(actor, input.call_id)
    if (call.startedBy !== actor.userId)
      throw new Refusal("只有發起通話的人能錄影")
    if (!meetConfigured()) throw new Error("meet is not configured")
    const [claimed] = await db
      .update(chatCalls)
      .set({ recordingSince: new Date() })
      .where(
        and(
          eq(chatCalls.id, call.id),
          isNull(chatCalls.endedAt),
          isNull(chatCalls.recordingSince)
        )
      )
      .returning()
    if (!claimed) return { recording: true }
    const title = channel.kind === "dm" ? "私訊通話" : `# ${channel.name}`
    try {
      const { egress } = await meetAction<{ egress: string }>("record_call", {
        room: call.room,
        title,
      })
      // The recorder takes seconds to come in: everyone sees the mark first.
      await markRecording(call.room, title)
      const [started] = await db
        .update(chatCalls)
        .set({ recordingEgress: egress, recorded: true })
        .where(
          and(eq(chatCalls.id, call.id), isNotNull(chatCalls.recordingSince))
        )
        .returning()
      // Stopped, or the call ended, while it was starting.
      if (!started) {
        await endRecording(call)
        return { recording: false }
      }
      await cardChanged(started)
    } catch (error) {
      await endRecording(claimed)
      throw error instanceof MeetRefused ? new Refusal(error.message) : error
    }
    return { recording: true }
  },
})

export const stopCallRecording = defineAction({
  name: "stop_call_recording",
  title: "停止錄影",
  description:
    "Stops recording a call the member is in now; what was recorded is kept. Anyone in the call may stop it, not only who started it.",
  kind: "mutation",
  live: true,
  idempotent: true,
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    const { call } = await callImIn(actor, input.call_id)
    await endRecording(call)
    return { recording: false }
  },
})

export const inviteStannyToCall = defineAction({
  name: "invite_stanny_to_call",
  title: "請小昱宏加入通話",
  description:
    "Brings Stanny, the lab's voice assistant, into a call the member is in now. Everyone sees it there. It listens, sees a shared screen, and answers out loud when someone says its name twice; it changes nothing for anyone.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    const { call } = await callImIn(actor, input.call_id)
    const [me] = await db
      .select({ username: user.username })
      .from(user)
      .where(eq(user.id, actor.userId))
    await inviteStanny(call.room, me?.username ?? actor.userId)
    return { invited: true }
  },
})

export const dismissStannyFromCall = defineAction({
  name: "dismiss_stanny_from_call",
  title: "請小昱宏離開通話",
  description:
    "Takes Stanny out of a call the member is in now. It stops listening at once.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    const { call } = await callImIn(actor, input.call_id)
    await dismissStanny(call.room)
    return { invited: false }
  },
})

type MeetRecording = {
  id: string
  startedAt: string
  endedAt: string
  files: { name: string; bytes: number }[]
  summary: string | null
}

export const getCallRecordings = defineAction({
  name: "get_call_recordings",
  title: "看通話錄影",
  description:
    "The recordings of a call in a channel or direct message the member is in, oldest first: id, started_at, ended_at, video and transcript (paths on this site, null until ready) and summary (Markdown, null until made). recording: it is being recorded now. A recording shows a minute or two after it stopped, its transcript some minutes later.",
  kind: "query",
  input: z.object({ call_id: callId }),
  run: async (actor, input) => {
    const call = await callOfMine(actor, input.call_id)
    const recording = !!call.recordingSince
    if (!call.recorded) return { recording, recorded: false, recordings: [] }
    const { recordings } = await meetAction<{ recordings: MeetRecording[] }>(
      "call_recordings",
      { room: call.room }
    )
    return {
      recording,
      recorded: true,
      recordings: recordings.map((r) => {
        const path = (extension: string) => {
          const file = r.files.find((f) => f.name.endsWith(extension))
          return file
            ? `/api/chat/calls/${call.id}/recordings/${encodeURIComponent(r.id)}/${encodeURIComponent(file.name)}`
            : null
        }
        return {
          id: r.id,
          started_at: r.startedAt,
          ended_at: r.endedAt,
          video: path(".mp4"),
          transcript: path(".txt"),
          summary: r.summary,
        }
      }),
    }
  },
})

export const callRecordingFile = defineAction({
  name: "call_recording_file",
  title: "播放通話錄影",
  description: "Streams one file of a call's recording to a member's browser.",
  kind: "query",
  mcpExcludedBecause:
    "It returns a file stream for the recording's own route, not data an agent reads; get_call_recordings gives the paths and the summary.",
  input: z.object({
    call_id: callId,
    recording_id: z.string().min(1).max(200),
    file: z.string().max(300),
    range: z.string().max(100).nullish(),
  }),
  run: async (actor, input) => {
    const call = await callOfMine(actor, input.call_id)
    // A recording's file names start with its room, and meet answers only for
    // files of the recording asked for: another call's never match here.
    if (
      !input.file.startsWith(`meet~${call.room}~`) ||
      !/\.(mp4|txt)$/.test(input.file)
    )
      throw new Refusal("找不到這個檔案")
    const response = await meetRecordingFile(
      input.recording_id,
      input.file,
      input.range
    )
    if (response.status === 404) throw new Refusal("找不到這個檔案")
    if (!response.ok && response.status !== 416)
      throw new Error(`meet ${response.status}`)
    return response
  },
})
