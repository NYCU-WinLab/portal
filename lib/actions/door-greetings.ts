import { Refusal } from "./define"
import { eq, inArray, isNotNull, or, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { type PanelRule, panelPhrases } from "@/lib/actions/door-phrases"
import { panelVoice } from "@/lib/actions/door-voice"
import { panelSoundRules } from "@/lib/actions/door-sound-rules"
import { panelPlaylists } from "@/lib/actions/door-sounds"
import { readSchedule } from "@/lib/actions/meetings-shared"
import { db } from "@/lib/db"
import {
  doorCards,
  doorGreetings,
  doorPlaylistItems,
  doorSounds,
  leaves,
  user,
} from "@/lib/db/schema"
import {
  panelName,
  REMIND_MINUTES,
  reminderText,
  soundLink,
  suffixProblem,
} from "@/lib/door-greeting"
import { taipeiToday } from "@/lib/leave-dates"
import { availableVoices, LAB_VOICE, resolveVoice } from "@/lib/tts"

async function upsert(
  userId: string,
  values: Partial<typeof doorGreetings.$inferInsert>
) {
  await db
    .insert(doorGreetings)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: doorGreetings.userId,
      set: { ...values, updatedAt: sql`now()` },
    })
}

export const getMyDoorGreeting = defineAction({
  name: "get_my_door_greeting",
  title: "我的門口歡迎",
  description:
    'How the lab door greets the signed-in member: suffix (shown after their name on the LED panel, null for the default ！！), speak_name (whether the door says "Hi <given name>" before the sound) and their playlist, the pool sounds the door picks from at random (empty plays one of the lab\'s defaults).',
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [[row], playlist] = await Promise.all([
      db
        .select({
          suffix: doorGreetings.suffix,
          speakName: doorGreetings.speakName,
        })
        .from(doorGreetings)
        .where(eq(doorGreetings.userId, actor.userId)),
      db
        .select({
          id: doorSounds.id,
          version: doorSounds.version,
          label: doorSounds.label,
        })
        .from(doorPlaylistItems)
        .innerJoin(doorSounds, eq(doorSounds.id, doorPlaylistItems.soundId))
        .where(eq(doorPlaylistItems.userId, actor.userId))
        .orderBy(doorPlaylistItems.createdAt),
    ])
    return {
      suffix: row?.suffix ?? null,
      speak_name: row?.speakName ?? true,
      playlist,
    }
  },
})

export const setDoorSuffix = defineAction({
  name: "set_door_suffix",
  refreshesDoorPanel: true,
  title: "設定門口後綴",
  description:
    "Sets what the door's LED panel shows after the signed-in member's name, at most 3 CJK characters or 6 ASCII characters; null or an empty string goes back to the default ！！.",
  kind: "mutation",
  input: z.object({ suffix: z.string().max(64).nullable() }),
  run: async (actor, { suffix }) => {
    const value = suffix?.normalize("NFC").trim() || null
    const problem = value && suffixProblem(value)
    if (problem) throw new Refusal(problem)
    await upsert(actor.userId, { suffix: value })
    return { suffix: value }
  },
})

export const setDoorSpeakName = defineAction({
  name: "set_door_speak_name",
  refreshesDoorPanel: true,
  title: "開門念名字",
  description:
    'Sets whether the lab door says "Hi <given name>" before the signed-in member\'s door sound (speak true, the default) or plays only the sound (false). Self only.',
  kind: "mutation",
  input: z.object({ speak: z.boolean() }),
  run: async (actor, { speak }) => {
    await upsert(actor.userId, { speakName: speak })
    return { speak_name: speak }
  },
})

// What the door panel reads (not actions: the panel is a machine with its
// own secret, /api/door/greetings and /api/door/meeting).

/**
 * Keyed by the name the panel shows (the member's name and the holder name
 * on each of their cards): suffix, and playlist, the pool sound ids the
 * door picks one of at random. pool links every listed sound, default
 * lists the ones for everyone else. color stays empty; per-member colors
 * were dropped in the move. quiet lists the names the door greets without
 * saying "Hi <name>". phrases is the lab's default spoken greeting
 * schedule the door picks from at open time, member_phrases each member's
 * own by name, which win over the defaults while one is in force; voice
 * links the clips in the lab's voice (CC's) by text and voices the clips in
 * every other voice a rule names (a rule's voice, absent for the lab's); a
 * clip with level true still needs loudness levelling. sound_rules is the lab's door
 * sound schedule: for a member with no playlist, one of the sounds of the
 * rules in force, before default.
 */
export async function panelGreetings() {
  const [
    suffixRows,
    { playlists, defaults, versions },
    { defaults: phrases, members: ownPhrases },
    { voice, voices },
    soundRules,
    available,
  ] = await Promise.all([
    db
      .select({
        userId: doorGreetings.userId,
        suffix: doorGreetings.suffix,
        speakName: doorGreetings.speakName,
      })
      .from(doorGreetings)
      .where(
        or(isNotNull(doorGreetings.suffix), eq(doorGreetings.speakName, false))
      ),
    panelPlaylists(),
    panelPhrases(),
    panelVoice(),
    panelSoundRules(),
    availableVoices(),
  ])
  // Each rule names its voice only when it is one the door may use now.
  const used = new Set<string>()
  const spoken = ({ voice: stored, ...rule }: PanelRule) => {
    const voice = resolveVoice(stored, available)
    if (voice === LAB_VOICE) return rule
    used.add(voice)
    return { ...rule, voice }
  }
  const suffixes = new Map(
    suffixRows.flatMap((row) =>
      row.suffix ? [[row.userId, row.suffix] as const] : []
    )
  )
  const silent = new Set(
    suffixRows.filter((row) => !row.speakName).map((row) => row.userId)
  )
  const ids = [
    ...new Set([
      ...suffixes.keys(),
      ...silent,
      ...playlists.keys(),
      ...ownPhrases.keys(),
    ]),
  ].sort()
  const [members, cards] = ids.length
    ? await Promise.all([
        db
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(inArray(user.id, ids)),
        db
          .select({ holderId: doorCards.holderId, name: doorCards.holderName })
          .from(doorCards)
          .where(inArray(doorCards.holderId, ids)),
      ])
    : [[], []]
  const names = new Map(members.map((member) => [member.id, member.name]))
  const suffix: Record<string, string> = {}
  const quiet = new Set<string>()
  const owners = new Map<string, string>()
  const playlist: Record<string, string[]> = {}
  const memberPhrases: Record<string, ReturnType<typeof spoken>[]> = {}
  const byMember: Record<
    string,
    {
      name: string
      suffix: string | null
      color: null
      playlist: string[]
      quiet: boolean
      voice: string | null
      phrases: ReturnType<typeof spoken>[]
    }
  > = {}
  const pool: Record<string, { url: string; version: string }> = {}
  const link = (soundId: string) =>
    (pool[soundId] ??= {
      url: soundLink(soundId),
      version: versions.get(soundId) ?? soundId,
    })
  for (const userId of ids) {
    const name = names.get(userId)
    if (name === undefined) continue
    const labels = [
      name,
      ...cards.filter((c) => c.holderId === userId).map((c) => c.name),
    ].map(panelName)
    const own = suffixes.get(userId)
    const list = playlists.get(userId) ?? []
    const rules = ownPhrases.get(userId)
    // Keyed by member id, so labels that shorten alike never share state.
    const spokenRules = rules ? rules.map(spoken) : []
    byMember[userId] = {
      name: panelName(name),
      suffix: own ?? null,
      color: null,
      playlist: list,
      quiet: silent.has(userId),
      // A voice only when the member's own phrases name one; else the lab's.
      voice: spokenRules.find((rule) => "voice" in rule)?.voice ?? null,
      phrases: spokenRules,
    }
    list.forEach(link)
    for (const label of labels) {
      // The first member to claim a name keeps it.
      if (!label) continue
      if (!owners.has(label)) {
        owners.set(label, userId)
        if (silent.has(userId)) quiet.add(label)
      }
      if (own && !(label in suffix)) suffix[label] = own
      if (list.length && !(label in playlist)) {
        playlist[label] = list
        list.forEach(link)
      }
      if (rules && !(label in memberPhrases))
        memberPhrases[label] = rules.map(spoken)
    }
  }
  for (const soundId of defaults) link(soundId)
  for (const rule of soundRules) rule.sounds.forEach(link)
  return {
    suffix,
    color: {},
    // Additive: the same per-member data keyed by member id.
    members: byMember,
    playlist,
    pool,
    default: defaults,
    // For members with an empty playlist, before the defaults: the door
    // pools the sounds of the rules in force at open time.
    sound_rules: soundRules,
    quiet: [...quiet].sort(),
    phrases: phrases.map(spoken),
    member_phrases: memberPhrases,
    voice,
    // Only the voices some rule names now: an unlisted or private voice's
    // clips stay stored but are not handed to the door.
    voices: Object.fromEntries(
      Object.entries(voices).filter(([name]) => used.has(name))
    ),
  }
}

const kindLabel: Record<string, string> = {
  regular: "報告",
  thesis: "碩論",
  speaker: "演講",
}

/** The next lab meeting, for the panel's countdown, or null. */
export async function panelMeeting() {
  const today = taipeiToday()
  const next = (await readSchedule()).find(
    (row) => row.date >= today && row.kind !== "holiday"
  )
  if (!next) return null
  const away = await db
    .select({ name: user.name })
    .from(leaves)
    .innerJoin(user, eq(user.id, leaves.userId))
    .where(eq(leaves.date, next.date))
    .orderBy(leaves.createdAt)
  return {
    starts_at: `${next.date}T${next.startsAt}:00+08:00`,
    location: next.location ?? "",
    type_label: kindLabel[next.kind] ?? "報告",
    presenter: next.presenter ? panelName(next.presenter.name) : null,
    questioners: next.questioners.map((q) => panelName(q.name)),
    absent: away.map((row) => panelName(row.name)),
    // What to say REMIND_MINUTES before it; the clip for this text is in
    // the voice links once the voice job has made it.
    reminder: reminderText(
      next.presenter ? panelName(next.presenter.name) : null,
      next.location ?? ""
    ),
    remind_minutes: REMIND_MINUTES,
  }
}
