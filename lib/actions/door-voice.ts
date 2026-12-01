import { Refusal } from "./define"
import { asc, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { announceChange, announceProgress } from "@/lib/actions/changes"
import { defineAction } from "@/lib/actions/define"
import { meetingReminder, panelPhrases } from "@/lib/actions/door-phrases"
import { db } from "@/lib/db"
import {
  doorCards,
  doorGreetings,
  doorPhrases,
  doorVoiceClips,
  user,
} from "@/lib/db/schema"
import { reloadGreetings } from "@/lib/display"
import {
  DEFAULT_BEFORE,
  panelName,
  soundType,
  spokenName,
  voiceLink,
  voiceParts,
} from "@/lib/door-greeting"
import { emitErrorLog } from "@/lib/otel"
import { ttsConfigured, ttsScore, ttsSpeak, ttsVoices } from "@/lib/tts"

// The door's spoken greeting in WinLab TTS voices (tts.winlab.tw): which
// voice each member is greeted in, the clips the door splices greetings
// from, and the job in this server process that speaks the missing ones.

/** The lab's voice: CC's, for members who chose none, the defaults' parts
 * and the meeting reminder. */
export const LAB_VOICE = "cctseng"

// Han characters IndexTTS misreads, said as a homophone instead (the old
// furnace job's door_say.tsv). Only what TTS is asked to say changes; the
// clip keeps the real text.
const SAY_AS: [string, string][] = [
  ["奕", "亦"],
  ["恒", "恆"],
  ["愷", "凱"],
  ["洺", "明"],
  ["琇", "秀"],
  ["薰", "勳"],
  ["彥廷", "彥庭"],
  ["汶", "文"],
  ["羿茗", "易明"],
  ["翊婕", "易捷"],
  ["叡", "瑞"],
]
const sayAs = (text: string) =>
  SAY_AS.reduce((said, [from, to]) => said.replaceAll(from, to), text)

// The voices members may pick, as tts.winlab.tw last listed them. A list
// counts only while it is fresh: past VERIFIED_MS without a successful
// read, nobody is greeted in a member's voice (the owner may have made it
// private since), and nothing new is spoken in one.
type VoiceList = { username: string; name: string }[]
const VOICES_TTL_MS = 5 * 60_000
const VERIFIED_MS = 15 * 60_000
const voiceCache = ((
  globalThis as {
    doorVoiceList?: { list: VoiceList | null; okAt: number; triedAt: number }
  }
).doorVoiceList ??= { list: null, okAt: 0, triedAt: 0 })

/** The voices every member may use, or null when tts.winlab.tw has not
 * answered lately. */
export async function availableVoices(): Promise<VoiceList | null> {
  if (!ttsConfigured()) return null
  // A failed read waits out the TTL too, so a page never waits on a
  // service that is down more than once every few minutes.
  if (Date.now() - voiceCache.triedAt >= VOICES_TTL_MS) {
    voiceCache.triedAt = Date.now()
    try {
      voiceCache.list = await ttsVoices()
      voiceCache.okAt = Date.now()
    } catch (error) {
      emitErrorLog(error, { job: "door_voice" })
    }
  }
  return Date.now() - voiceCache.okAt < VERIFIED_MS ? voiceCache.list : null
}

/** The voice a member is greeted in: the one they chose while tts.winlab.tw
 * still lists it as shared, else the lab's. */
function resolveVoice(chosen: string | null, available: VoiceList | null) {
  if (!chosen || !available) return LAB_VOICE
  return available.some((v) => v.username === chosen) ? chosen : LAB_VOICE
}

/** Each member's voice by user id, only those not greeted in the lab's.
 * saved: every stored choice, checked or not, for keeping its clips while
 * the voice is briefly unlisted. */
export async function memberVoices({ saved = false } = {}) {
  const [rows, available] = await Promise.all([
    db
      .select({ userId: doorGreetings.userId, voice: doorGreetings.voice })
      .from(doorGreetings)
      .where(sql`${doorGreetings.voice} is not null`),
    saved ? null : availableVoices(),
  ])
  const voices = new Map<string, string>()
  for (const row of rows) {
    const voice = saved ? row.voice : resolveVoice(row.voice, available)
    if (voice && voice !== LAB_VOICE) voices.set(row.userId, voice)
  }
  return voices
}

export type VoiceText = { voice: string; text: string }
const key = (item: VoiceText) => `${item.voice}\n${item.text}`

/** Every clip the door may speak: each name with the default "Hi，", the
 * defaults' parts and the member's own phrases' parts, in the lab's voice
 * for everyone (the fallback while a member's voice is missing a part) and
 * in the member's own voice too, and the meeting reminder in the lab's.
 * The name ends in "。" and, when some rule says more after it, in "，".
 * paused also counts paused rules, members who turned the spoken Hi off and
 * every saved voice choice, listed or not: what prune keeps. */
export async function voiceTexts({ paused = false } = {}) {
  const [phrases, members, cards, greetings, voices] = await Promise.all([
    db
      .select({
        before: doorPhrases.before,
        after: doorPhrases.after,
        userId: doorPhrases.userId,
      })
      .from(doorPhrases)
      .where(paused ? undefined : eq(doorPhrases.enabled, true)),
    db.select({ id: user.id, name: user.name }).from(user),
    db
      .select({ holderId: doorCards.holderId, name: doorCards.holderName })
      .from(doorCards),
    db
      .select({
        userId: doorGreetings.userId,
        suffix: doorGreetings.suffix,
        speakName: doorGreetings.speakName,
      })
      .from(doorGreetings),
    memberVoices({ saved: paused }),
  ])
  const byUser = new Map(greetings.map((row) => [row.userId, row]))
  const defaults = [
    { before: DEFAULT_BEFORE, after: "" },
    ...phrases.filter((rule) => rule.userId === null),
  ]
  const items = new Map<string, VoiceText>()
  const put = (item: VoiceText) => items.set(key(item), item)
  const add = (label: string, userId: string | null) => {
    const greeting = userId ? byUser.get(userId) : undefined
    if (!label || (!paused && greeting?.speakName === false)) return
    const name = spokenName(label, greeting?.suffix ?? null)
    const own = userId ? phrases.filter((rule) => rule.userId === userId) : []
    const chosen = userId ? voices.get(userId) : undefined
    for (const voice of chosen ? [LAB_VOICE, chosen] : [LAB_VOICE])
      for (const rule of [...defaults, ...own])
        for (const text of voiceParts(name, rule.before, rule.after))
          put({ voice, text })
  }
  for (const member of members) add(panelName(member.name), member.id)
  for (const card of cards) add(panelName(card.name), card.holderId)
  const reminder = await meetingReminder()
  if (reminder) put({ voice: LAB_VOICE, text: reminder })
  return [...items.values()].sort(
    (a, b) => a.voice.localeCompare(b.voice) || a.text.localeCompare(b.text)
  )
}

type PanelClip = { url: string; version: string; level?: true }

/** Links to the clips the door has, keyed by text: voice in the lab's,
 * voices by every other voice. level marks a clip the door still has to
 * loudness-level. */
export async function panelVoice() {
  const rows = await db
    .select({
      id: doorVoiceClips.id,
      voice: doorVoiceClips.voice,
      text: doorVoiceClips.text,
      leveled: doorVoiceClips.leveled,
    })
    .from(doorVoiceClips)
  const voice: Record<string, PanelClip> = {}
  const voices: Record<string, Record<string, PanelClip>> = {}
  for (const row of rows) {
    const clip: PanelClip = {
      url: voiceLink(row.id),
      version: row.id,
      ...(!row.leveled && { level: true as const }),
    }
    if (row.voice === LAB_VOICE) voice[row.text] = clip
    else (voices[row.voice] ??= {})[row.text] = clip
  }
  return { voice, voices }
}

/** Deletes the clips the door can no longer say: a deleted rule, a renamed
 * member, a voice nobody has chosen any more. A paused rule, a member who
 * turned the spoken Hi off and a chosen voice tts.winlab.tw does not list
 * right now keep theirs. */
export async function pruneVoiceClips() {
  const needed = new Set((await voiceTexts({ paused: true })).map(key))
  // voiceTexts always holds the default "Hi，" parts; an empty list means
  // something went wrong, so keep every clip.
  if (needed.size === 0) return 0
  const rows = await db
    .select({
      id: doorVoiceClips.id,
      voice: doorVoiceClips.voice,
      text: doorVoiceClips.text,
    })
    .from(doorVoiceClips)
  let pruned = 0
  for (const row of rows) {
    if (needed.has(key(row))) continue
    await db.delete(doorVoiceClips).where(eq(doorVoiceClips.id, row.id))
    pruned++
  }
  return pruned
}

/** The clips the door needs and does not have, in the order the job makes
 * them: the meeting reminder, which is due at a set time, then the rules'
 * own parts, since a new rule waits on those, then the names. */
export async function missingVoiceTexts() {
  const [needed, have, rules, reminder] = await Promise.all([
    voiceTexts(),
    db
      .select({ voice: doorVoiceClips.voice, text: doorVoiceClips.text })
      .from(doorVoiceClips),
    panelPhrases(),
    meetingReminder(),
  ])
  const done = new Set(have.map(key))
  const own = new Set(
    [rules.defaults, ...rules.members.values()]
      .flat()
      .flatMap((rule) => voiceParts("", rule.before, rule.after))
  )
  const missing = needed.filter((item) => !done.has(key(item)))
  const isReminder = (item: VoiceText) =>
    item.voice === LAB_VOICE && item.text === reminder
  return [
    ...missing.filter(isReminder),
    ...missing.filter((item) => !isReminder(item) && own.has(item.text)),
    ...missing.filter((item) => !isReminder(item) && !own.has(item.text)),
  ]
}

// The job's progress, in this process's memory: it changes every few
// seconds and means nothing after a restart.
const TAKES = 3
const GOOD_ENOUGH = 0.98
const TICK_MS = 10_000
const ONLINE_MS = 60_000
const RETRY_AFTER_MS = 60 * 60_000
// After PAUSE_AFTER failures in a row (any clip) the job stops calling
// tts.winlab.tw: 5 minutes, doubling per further failure up to an hour.
const PAUSE_AFTER = 5
const PAUSE_MS = 5 * 60_000
const PAUSE_MAX_MS = 60 * 60_000
type VoiceJob = {
  voice: string | null
  text: string | null
  step: number
  steps: number
  seenAt: number
  running: boolean
  // voice\ntext -> failures and the last one's time
  failed: Map<string, { count: number; at: number }>
  // failures in a row across all clips, and when the pause ends
  streak: number
  pausedUntil: number
}
const voiceJob = ((globalThis as { doorVoiceJob?: VoiceJob }).doorVoiceJob ??= {
  voice: null,
  text: null,
  step: 0,
  steps: 0,
  seenAt: 0,
  running: false,
  failed: new Map(),
  streak: 0,
  pausedUntil: 0,
})

/** How long to stop calling TTS after this many failures in a row. */
export function pauseFor(streak: number) {
  if (streak < PAUSE_AFTER) return 0
  return Math.min(PAUSE_MS * 2 ** (streak - PAUSE_AFTER), PAUSE_MAX_MS)
}

async function progress(item: VoiceText | null, step = 0) {
  Object.assign(voiceJob, {
    voice: item?.voice ?? null,
    text: item?.text ?? null,
    step,
    steps: item ? TAKES + 1 : 0,
    seenAt: Date.now(),
  })
  await announceProgress("door_voice").catch(() => {})
}

/** What the job is doing, for the door admins' pages: online while it runs
 * its ticks, and the clip it is making, if that is still missing. */
export function voiceJobStatus(missing: VoiceText[]) {
  const online = ttsConfigured() && Date.now() - voiceJob.seenAt < ONLINE_MS
  const making =
    online &&
    voiceJob.text !== null &&
    missing.some(
      (item) => item.voice === voiceJob.voice && item.text === voiceJob.text
    )
  return {
    online,
    voice: making ? voiceJob.voice : null,
    text: making ? voiceJob.text : null,
    step: making ? voiceJob.step : 0,
    steps: making ? voiceJob.steps : 0,
  }
}
export type VoiceJobStatus = ReturnType<typeof voiceJobStatus>

/** Speaks one clip TAKES times at most and keeps the take Whisper hears
 * closest to the text. */
async function make(item: VoiceText) {
  const said = sayAs(item.text)
  let best: { audio: Buffer; score: number } | null = null
  for (let take = 0; take < TAKES; take++) {
    await progress(item, take + 1)
    const audio = await ttsSpeak(said, item.voice)
    const score = await ttsScore(audio, said)
    if (!best || score > best.score) best = { audio, score }
    if (score >= GOOD_ENOUGH) break
  }
  await progress(item, TAKES + 1)
  const type = best && soundType(best.audio)
  if (!best || !type) throw new Error("tts returned no audio")
  await db
    .insert(doorVoiceClips)
    .values({
      voice: item.voice,
      text: item.text,
      audio: best.audio,
      audioType: type,
    })
    .onConflictDoNothing()
  await announceChange("store_door_voice_clip").catch(() => {})
  void reloadGreetings()
}

/** One pass: prune, then make every missing clip, one at a time. */
async function tick() {
  if (voiceJob.running) return
  voiceJob.running = true
  try {
    voiceJob.seenAt = Date.now()
    await pruneVoiceClips()
    for (;;) {
      const now = Date.now()
      if (now < voiceJob.pausedUntil) break
      const next = (await missingVoiceTexts()).find((item) => {
        const failed = voiceJob.failed.get(key(item))
        return !failed || failed.count < 3 || now - failed.at > RETRY_AFTER_MS
      })
      if (!next) break
      try {
        await make(next)
        voiceJob.failed.delete(key(next))
        voiceJob.streak = 0
        voiceJob.pausedUntil = 0
      } catch (error) {
        voiceJob.streak++
        voiceJob.pausedUntil = Date.now() + pauseFor(voiceJob.streak)
        const failed = voiceJob.failed.get(key(next))
        voiceJob.failed.set(key(next), {
          count: (failed?.count ?? 0) + 1,
          at: Date.now(),
        })
        emitErrorLog(error, { job: "door_voice" })
        break
      }
    }
  } finally {
    voiceJob.running = false
    if (voiceJob.text !== null) await progress(null)
    voiceJob.seenAt = Date.now()
  }
}

/** Makes the door's clips through tts.winlab.tw, from the server process;
 * only with TTS_API_KEY set. */
export function startDoorVoiceJob() {
  if (!ttsConfigured()) return
  const run = () => void tick().catch((error) => emitErrorLog(error, {}))
  setInterval(run, TICK_MS).unref()
  run()
}

// Members' choice of voice.

export const listDoorVoices = defineAction({
  name: "list_door_voices",
  title: "門口聲音選項",
  description:
    "The WinLab TTS voices the door can greet a member in: every member's shared voice on tts.winlab.tw, by username, and lab, the lab's voice (CC's) used when a member chose none. Empty when tts.winlab.tw cannot be reached.",
  kind: "query",
  input: z.object({}),
  run: async () => ({
    lab: LAB_VOICE,
    voices: (await availableVoices()) ?? [],
  }),
})

export const setDoorVoice = defineAction({
  name: "set_door_voice",
  refreshesDoorPanel: true,
  title: "設定門口聲音",
  description:
    "Sets the voice the lab door greets the signed-in member in, by a username from list_door_voices; null goes back to the lab's voice. The door speaks in it once its clips are made, usually within a few minutes, and in the lab's voice until then. Self only.",
  kind: "mutation",
  input: z.object({ voice: z.string().max(100).nullable() }),
  run: async (actor, { voice }) => {
    let value: string | null = voice?.trim() || null
    if (value === LAB_VOICE) value = null
    if (value) {
      const available = await availableVoices()
      if (!available) throw new Refusal("語音服務暫時連不上，請稍後再試")
      if (!available.some((v) => v.username === value))
        throw new Refusal("找不到這個聲音")
    }
    await db
      .insert(doorGreetings)
      .values({ userId: actor.userId, voice: value })
      .onConflictDoUpdate({
        target: doorGreetings.userId,
        set: { voice: value, updatedAt: sql`now()` },
      })
    return { voice: value ?? LAB_VOICE }
  },
})

// The door admins' clip list.

export const listDoorVoiceClips = defineAction({
  name: "list_door_voice_clips",
  admin: "door",
  title: "門口語音",
  description:
    'The clips the door speaks greetings with, one per voice and text ("晚安，", "詠翔，", "詠翔。"); voice is a WinLab TTS username, cctseng (CC\'s) for the lab. missing lists the ones the door needs and has no clip for, in the order the voice job makes them through tts.winlab.tw. job is that job: online while it runs, voice and text the clip it is making now, step of steps done. Door admins only.',
  kind: "query",
  input: z.object({}),
  run: async () => {
    const [rows, missing, available] = await Promise.all([
      db
        .select({
          id: doorVoiceClips.id,
          voice: doorVoiceClips.voice,
          text: doorVoiceClips.text,
          createdAt: doorVoiceClips.createdAt,
        })
        .from(doorVoiceClips)
        .orderBy(asc(doorVoiceClips.voice), asc(doorVoiceClips.text)),
      missingVoiceTexts(),
      availableVoices(),
    ])
    const names = Object.fromEntries(
      (available ?? []).map((v) => [v.username, v.name])
    )
    return {
      clips: rows,
      missing,
      job: voiceJobStatus(missing),
      voice_names: names,
    }
  },
})

export async function panelVoiceClip(id: string) {
  const [row] = await db
    .select({ audio: doorVoiceClips.audio, type: doorVoiceClips.audioType })
    .from(doorVoiceClips)
    .where(eq(doorVoiceClips.id, id))
  return row ? { bytes: row.audio, type: row.type } : null
}

export const getDoorVoiceClip = defineAction({
  name: "get_door_voice_clip",
  admin: "door",
  title: "試聽門口語音",
  description:
    "One voice clip as base64 with its content type, to listen to it. Door admins only.",
  kind: "query",
  input: z.object({ id: z.uuid("找不到這段語音") }),
  run: async (actor, { id }) => {
    const clip = await panelVoiceClip(id)
    if (!clip) throw new Refusal("找不到這段語音")
    return { contentType: clip.type, base64: clip.bytes.toString("base64") }
  },
})

export const deleteDoorVoiceClip = defineAction({
  name: "delete_door_voice_clip",
  admin: "door",
  refreshesDoorPanel: true,
  title: "重錄門口語音",
  description:
    "Deletes one voice clip, for example a badly pronounced name. The door speaks that text in the stock voice until the voice job makes it again, usually within a minute. Door admins only.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: z.uuid("找不到這段語音") }),
  run: async (actor, { id }) => {
    const [row] = await db
      .delete(doorVoiceClips)
      .where(eq(doorVoiceClips.id, id))
      .returning({ voice: doorVoiceClips.voice, text: doorVoiceClips.text })
    if (!row) throw new Refusal("找不到這段語音")
    // A re-record starts over, even for a clip that failed before.
    voiceJob.failed.delete(key(row))
    return { id, voice: row.voice, text: row.text }
  },
})
