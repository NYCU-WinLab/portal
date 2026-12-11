import { Refusal } from "./define"
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  notInArray,
  sql,
} from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import {
  currentItem,
  describeItems,
  dropRecommendations,
  likedAmong,
  liveItemOf,
  logActivity,
  playerRow,
  positionNow,
  queuedItems,
  recentActivities,
  saveTracks,
  sortKeys,
  type Tx,
  withQueue,
} from "@/lib/actions/music-queue"
import { db } from "@/lib/db"
import {
  musicLyrics,
  musicLikes,
  musicPlayer,
  musicPlaylists,
  musicPlaylistSongs,
  musicQueueItems,
  musicTracks,
  user,
} from "@/lib/db/schema"
import * as bilibili from "@/lib/bilibili"
import { findLyrics, LyricsUnavailable, parseLrc } from "@/lib/lrclib"
import * as twitch from "@/lib/twitch"
import {
  getPlaylist,
  getTrack,
  parseLink,
  PLAYLIST_LIMIT,
  searchSongs,
  type Track,
} from "@/lib/youtube"

/** The player counts as online when it reported within this long. */
const ONLINE_MS = 45_000

// A YouTube video id as is; other sources carry a prefix (bilibili:, twitch:).
const videoId = z.union(
  [
    z.string().regex(/^[\w-]{11}$/),
    z.string().regex(new RegExp(bilibili.ID_PATTERN)),
    z.string().regex(new RegExp(twitch.ID_PATTERN)),
  ],
  "不是 YouTube、Bilibili 影片或 Twitch 頻道"
)

/** One song's details from the source its id names. */
function trackOf(id: string): Promise<Track> {
  if (id.startsWith("bilibili:")) return bilibili.getTrack(id)
  if (id.startsWith("twitch:")) return twitch.getTrack(id)
  return getTrack(id)
}
const itemId = z.uuid("找不到這首")

export const nowPlaying = defineAction({
  name: "now_playing",
  title: "正在播放",
  description:
    "The song playing on the lab HomePod: title, artist, who added it and how (queue, next or cut_in), whether the caller liked it, position in seconds, paused, volume (0-100), autoplay (recommend a song when the queue runs dry) and whether the player on the lab network is online.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const state = await playerRow()
    const [item] = await db
      .select()
      .from(musicQueueItems)
      .where(eq(musicQueueItems.status, "playing"))
      .limit(1)
    const [current] = item ? await describeItems(db, actor.userId, [item]) : []
    return {
      current: current ?? null,
      paused: state?.paused ?? false,
      volume: state?.volume ?? 40,
      autoplay: state?.autoplay ?? true,
      positionS: state ? Math.round(positionNow(state) * 10) / 10 : 0,
      state: state?.state ?? "idle",
      error: state?.error ?? null,
      online: Boolean(
        state?.seenAt && Date.now() - state.seenAt.getTime() < ONLINE_MS
      ),
    }
  },
})

export const listQueue = defineAction({
  name: "list_queue",
  title: "播放佇列",
  description:
    "Songs waiting to play, in order, each with who added it and how (queue, next, cut_in) and whether the caller liked it. The playing song is not included; see now_playing.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => ({
    items: await describeItems(db, actor.userId, await queuedItems()),
  }),
})

export const listActivity = defineAction({
  name: "list_activity",
  title: "誰做了什麼",
  description:
    "Recent actions, newest first: who added, cut in, skipped, removed, paused, resumed or changed the volume (a member's clicks within a minute show as the level they ended on), with the song title and, for playlists, how many songs.",
  kind: "query",
  input: z.object({ limit: z.number().int().min(1).max(100).default(30) }),
  run: async (_actor, { limit }) => ({
    activities: await recentActivities(limit),
  }),
})

export const searchMusic = defineAction({
  name: "search_music",
  title: "搜尋歌曲",
  description:
    "Search YouTube Music for songs and videos (music videos, covers, live takes), or resolve a pasted link: YouTube / YouTube Music, a Bilibili video (bilibili.com, b23.tv) or a live Twitch channel (twitch.tv). A song link returns that song; a playlist link returns the playlist (id, title, song count) and its first songs. Add results with add_song or add_playlist.",
  kind: "query",
  input: z.object({
    query: z.string().trim().min(1, "輸入歌名或連結").max(300),
  }),
  run: async (_actor, { query }) => {
    const other = twitch.parseLink(query) ?? (await bilibili.parseLink(query))
    if (other) return { tracks: [await trackOf(other)], playlist: null }
    const link = parseLink(query)
    if (link?.kind === "video")
      return { tracks: [await getTrack(link.videoId)], playlist: null }
    if (link?.kind === "playlist") {
      const list = await getPlaylist(link.playlistId)
      return {
        tracks: list.tracks.slice(0, 20),
        playlist: {
          id: link.playlistId,
          title: list.title,
          count: list.tracks.length,
        },
      }
    }
    return { tracks: await searchSongs(query), playlist: null }
  },
})

export const addSong = defineAction({
  name: "add_song",
  title: "點歌",
  description:
    "Queue a song by id: a YouTube video id, bilibili:<bvid> (bilibili:<bvid>_p<n> for part n) or twitch:<channel> for a channel that is live now; search_music turns a link into one. as=queue adds it at the end, as=next plays it after the current song, as=cut_in plays it now and puts the current song back at the front to resume later. Waiting recommendations (added_as auto) give way and are taken out. A song already in the queue is not added twice: queue leaves it where it is, next moves it to the front, cut_in plays it now.",
  kind: "mutation",
  input: z.object({
    videoId,
    as: z.enum(["queue", "next", "cut_in"]).default("queue"),
  }),
  run: async (actor, input) => {
    const track = await trackOf(input.videoId)
    return withQueue(async (tx) => {
      await dropRecommendations(tx)
      await saveTracks(tx, [track])
      const keys = await sortKeys(tx)
      const existing = await liveItemOf(tx, input.videoId)
      if (existing) {
        if (input.as === "queue") return { itemId: existing.id, already: true }
        if (existing.status === "queued") {
          await tx
            .update(musicQueueItems)
            .set({ sort: keys.front })
            .where(eq(musicQueueItems.id, existing.id))
          if (input.as === "cut_in") await cutIn(tx, existing.id)
        }
        await logActivity(tx, {
          userId: actor.userId,
          kind: input.as,
          itemId: existing.id,
        })
        return { itemId: existing.id, already: true }
      }
      const [item] = await tx
        .insert(musicQueueItems)
        .values({
          videoId: input.videoId,
          sort: input.as === "queue" ? keys.end : keys.front,
          addedBy: actor.userId,
          addedAs: input.as,
        })
        .returning({ id: musicQueueItems.id })
      if (input.as === "cut_in") await cutIn(tx, item.id)
      await logActivity(tx, {
        userId: actor.userId,
        kind: input.as === "queue" ? "add" : input.as,
        itemId: item.id,
      })
      return { itemId: item.id, already: false }
    })
  },
})

// Plays the item now: the current song goes back to the front of the queue
// and will resume where it was.
async function cutIn(tx: Tx, id: string) {
  const playing = await currentItem(tx)
  if (playing?.id === id) return
  const state = await playerRow(tx)
  const { front } = await sortKeys(tx)
  if (playing)
    await tx
      .update(musicQueueItems)
      .set({
        status: "queued",
        sort: front,
        resumeAtS: state ? Math.max(0, positionNow(state) - 2) : 0,
      })
      .where(eq(musicQueueItems.id, playing.id))
  await tx
    .update(musicQueueItems)
    .set({ status: "playing", startedAt: new Date(), sort: front - 1 })
    .where(eq(musicQueueItems.id, id))
  await tx
    .update(musicPlayer)
    .set({
      positionS: 0,
      positionAt: null,
      state: "loading",
      error: null,
      paused: false,
    })
    .where(eq(musicPlayer.id, 1))
}

export const addPlaylist = defineAction({
  name: "add_playlist",
  title: "加入歌單",
  description: `Queue every song of a YouTube or YouTube Music playlist (link or id) at the end, at most ${PLAYLIST_LIMIT}. Songs already in the queue are skipped.`,
  kind: "mutation",
  input: z.object({ playlist: z.string().trim().min(1).max(300) }),
  run: async (actor, input) => {
    const link = parseLink(input.playlist)
    const playlistId =
      link?.kind === "playlist"
        ? link.playlistId
        : /^[\w-]{10,}$/.test(input.playlist)
          ? input.playlist
          : null
    if (!playlistId) throw new Refusal("不是 YouTube 歌單連結")
    const list = await getPlaylist(playlistId)
    if (!list.tracks.length) throw new Refusal("這個歌單是空的或看不到")
    return withQueue(async (tx) => {
      await dropRecommendations(tx)
      await saveTracks(tx, list.tracks)
      let { end } = await sortKeys(tx)
      let added = 0
      for (const track of list.tracks) {
        if (await liveItemOf(tx, track.videoId)) continue
        await tx.insert(musicQueueItems).values({
          videoId: track.videoId,
          sort: end++,
          addedBy: actor.userId,
          playlistId,
        })
        added++
      }
      await logActivity(tx, {
        userId: actor.userId,
        kind: "playlist",
        detail: { count: added, title: list.title },
      })
      return { added, total: list.tracks.length, title: list.title }
    })
  },
})

export const playNext = defineAction({
  name: "play_next",
  title: "下一首播",
  description:
    "Move a waiting song (by queue item id) to the front, so it plays right after the current one.",
  kind: "mutation",
  input: z.object({ itemId }),
  run: async (actor, { itemId: id }) =>
    withQueue(async (tx) => {
      const { front } = await sortKeys(tx)
      const moved = await tx
        .update(musicQueueItems)
        .set({ sort: front })
        .where(
          and(eq(musicQueueItems.id, id), eq(musicQueueItems.status, "queued"))
        )
        .returning({ id: musicQueueItems.id })
      if (!moved.length) throw new Refusal("這首已經不在佇列裡")
      await logActivity(tx, { userId: actor.userId, kind: "next", itemId: id })
      return { ok: true }
    }),
})

export const skipSong = defineAction({
  name: "skip_song",
  title: "跳過",
  description:
    "Skip the playing song; the next waiting song starts. Pass the playing item's id so a late click cannot skip the song after it.",
  kind: "mutation",
  input: z.object({ itemId }),
  run: async (actor, { itemId: id }) =>
    withQueue(async (tx) => {
      const skipped = await tx
        .update(musicQueueItems)
        .set({ status: "skipped", endedAt: new Date(), endedBy: actor.userId })
        .where(
          and(eq(musicQueueItems.id, id), eq(musicQueueItems.status, "playing"))
        )
        .returning({ id: musicQueueItems.id })
      if (!skipped.length) throw new Refusal("這首已經播完了")
      await logActivity(tx, { userId: actor.userId, kind: "skip", itemId: id })
      return { ok: true }
    }),
})

export const previousSong = defineAction({
  name: "previous_song",
  title: "上一首",
  description:
    "Play the song that ended most recently and is not in the queue now. The current song goes back to the front of the queue and resumes where it was, so pressing again steps further back.",
  kind: "mutation",
  input: z.object({}),
  run: async (actor) =>
    withQueue(async (tx) => {
      const live = (await queuedItems(tx)).map((item) => item.videoId)
      const playing = await currentItem(tx)
      if (playing) live.push(playing.videoId)
      const [last] = await tx
        .select({ videoId: musicQueueItems.videoId })
        .from(musicQueueItems)
        .where(
          and(
            inArray(musicQueueItems.status, ["done", "skipped"]),
            live.length ? notInArray(musicQueueItems.videoId, live) : undefined
          )
        )
        .orderBy(desc(musicQueueItems.endedAt))
        .limit(1)
      if (!last) throw new Refusal("沒有上一首")
      const { front } = await sortKeys(tx)
      const [item] = await tx
        .insert(musicQueueItems)
        .values({
          videoId: last.videoId,
          sort: front,
          addedBy: actor.userId,
          addedAs: "cut_in",
        })
        .returning({ id: musicQueueItems.id })
      await cutIn(tx, item.id)
      await logActivity(tx, {
        userId: actor.userId,
        kind: "previous",
        itemId: item.id,
      })
      return { itemId: item.id }
    }),
})

export const removeSong = defineAction({
  name: "remove_song",
  title: "移出佇列",
  description: "Take a waiting song (by queue item id) out of the queue.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ itemId }),
  run: async (actor, { itemId: id }) =>
    withQueue(async (tx) => {
      const removed = await tx
        .update(musicQueueItems)
        .set({ status: "removed", endedAt: new Date(), endedBy: actor.userId })
        .where(
          and(eq(musicQueueItems.id, id), eq(musicQueueItems.status, "queued"))
        )
        .returning({ id: musicQueueItems.id })
      if (!removed.length) throw new Refusal("這首已經不在佇列裡")
      await logActivity(tx, {
        userId: actor.userId,
        kind: "remove",
        itemId: id,
      })
      return { ok: true }
    }),
})

export const clearQueue = defineAction({
  name: "clear_queue",
  title: "清空佇列",
  description:
    "Take every waiting song out of the queue. The playing song keeps playing.",
  kind: "mutation",
  idempotent: true,
  input: z.object({}),
  run: async (actor) =>
    withQueue(async (tx) => {
      const removed = await tx
        .update(musicQueueItems)
        .set({ status: "removed", endedAt: new Date(), endedBy: actor.userId })
        .where(eq(musicQueueItems.status, "queued"))
        .returning({ id: musicQueueItems.id })
      if (!removed.length) throw new Refusal("佇列已經是空的")
      await logActivity(tx, {
        userId: actor.userId,
        kind: "clear",
        detail: { count: removed.length },
      })
      return { count: removed.length }
    }),
})

export const setPaused = defineAction({
  name: "set_paused",
  title: "暫停或繼續",
  description:
    "Pause (paused=true) or resume (paused=false) the music on the lab HomePod. Resuming continues the song where it stopped.",
  kind: "mutation",
  input: z.object({ paused: z.boolean() }),
  run: async (actor, { paused }) =>
    withQueue(async (tx) => {
      const state = await playerRow(tx)
      if (state?.paused === paused) return { paused }
      const playing = await currentItem(tx)
      if (paused && playing && state)
        await tx
          .update(musicQueueItems)
          .set({ resumeAtS: positionNow(state) })
          .where(eq(musicQueueItems.id, playing.id))
      await tx
        .update(musicPlayer)
        .set({ paused, error: null })
        .where(eq(musicPlayer.id, 1))
      await logActivity(tx, {
        userId: actor.userId,
        kind: paused ? "pause" : "resume",
        itemId: playing?.id,
      })
      return { paused }
    }),
})

export const setVolume = defineAction({
  name: "set_volume",
  title: "調音量",
  description: "Set the lab HomePod's volume for the music, 0 to 100.",
  kind: "mutation",
  input: z.object({ volume: z.number().int().min(0).max(100) }),
  run: async (actor, { volume }) =>
    withQueue(async (tx) => {
      await tx.update(musicPlayer).set({ volume }).where(eq(musicPlayer.id, 1))
      await logActivity(tx, {
        userId: actor.userId,
        kind: "volume",
        detail: { volume },
      })
      return { volume }
    }),
})

export const listPlayed = defineAction({
  name: "list_played",
  title: "播過的歌",
  description:
    "Songs that finished, were skipped or removed, newest first, with who added and who skipped or removed them and whether the caller liked each.",
  kind: "query",
  input: z.object({ limit: z.number().int().min(1).max(100).default(30) }),
  run: async (actor, { limit }) => {
    const items = await db
      .select()
      .from(musicQueueItems)
      .where(isNotNull(musicQueueItems.endedAt))
      .orderBy(desc(musicQueueItems.endedAt))
      .limit(limit)
    return { items: await describeItems(db, actor.userId, items) }
  },
})

/** A song LRCLIB did not have is asked again after this long. */
const LYRICS_RETRY_MS = 7 * 24 * 3600_000

export const getLyrics = defineAction({
  name: "get_lyrics",
  title: "歌詞",
  description:
    "Lyrics of a queued or played song to follow along (the page and the WinLab Mac app show them): timed lines (start second and text) when LRCLIB has them, else plain lines, else none.",
  kind: "query",
  input: z.object({ videoId }),
  run: async (_actor, { videoId }) => {
    const [track] = await db
      .select()
      .from(musicTracks)
      .where(eq(musicTracks.videoId, videoId))
      .limit(1)
    if (!track) throw new Refusal("找不到這首")
    let [row] = await db
      .select()
      .from(musicLyrics)
      .where(eq(musicLyrics.videoId, videoId))
      .limit(1)
    const stale =
      row &&
      !row.synced &&
      !row.plain &&
      Date.now() - row.fetchedAt.getTime() > LYRICS_RETRY_MS
    if (!row || stale) {
      // When LRCLIB is down the song gets no row, so the next open asks again
      // instead of remembering "no lyrics" for a week.
      const found = await findLyrics(
        track.title,
        track.artist,
        track.durationS
      ).catch((error) => {
        if (error instanceof LyricsUnavailable) return null
        throw error
      })
      if (!found) return { timed: false, lines: [] }
      ;[row] = await db
        .insert(musicLyrics)
        .values({ videoId, ...found })
        .onConflictDoUpdate({
          target: musicLyrics.videoId,
          set: { ...found, fetchedAt: new Date() },
        })
        .returning()
    }
    if (row.synced) return { timed: true, lines: parseLrc(row.synced) }
    return {
      timed: false,
      lines: (row.plain ?? "")
        .split(/\r?\n/)
        .map((text) => ({ atS: null, text: text.trim() })),
    }
  },
})

export const setAutoplay = defineAction({
  name: "set_autoplay",
  title: "自動推薦",
  description:
    "Turn autoplay on or off for everyone. On, when nothing waits in the queue, music adds a song YouTube Music recommends after one a member picked recently (added_as auto). Skipping it works like any song.",
  kind: "mutation",
  input: z.object({ on: z.boolean() }),
  run: async (actor, { on }) =>
    withQueue(async (tx) => {
      await tx
        .update(musicPlayer)
        .set({ autoplay: on })
        .where(eq(musicPlayer.id, 1))
      if (!on) await dropRecommendations(tx)
      await logActivity(tx, {
        userId: actor.userId,
        kind: "autoplay",
        detail: { on },
      })
      return { autoplay: on }
    }),
})

/** Most songs one member can keep liked. */
const LIKE_MAX = 500

export const likeSong = defineAction({
  name: "like_song",
  title: "按愛心",
  description: `Like a song by YouTube video id, so it is kept in the caller's own list (list_liked_songs). Likes are private to the caller and belong to the song, not to a queue item. Liking a liked song changes nothing. At most ${LIKE_MAX} songs per member.`,
  kind: "mutation",
  additive: true,
  input: z.object({ videoId }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      const [track] = await tx
        .select({ videoId: musicTracks.videoId })
        .from(musicTracks)
        .where(eq(musicTracks.videoId, input.videoId))
      if (!track) throw new Refusal("找不到這首歌")
      // One member's likes take turns, so two at once cannot both pass the
      // cap.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('music_likes'), hashtext(${actor.userId}))`
      )
      if ((await likedAmong(tx, actor.userId, [input.videoId])).size)
        return { liked: true }
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(musicLikes)
        .where(eq(musicLikes.userId, actor.userId))
      if (count >= LIKE_MAX) throw new Refusal(`最多收藏 ${LIKE_MAX} 首`)
      await tx
        .insert(musicLikes)
        .values({ userId: actor.userId, videoId: input.videoId })
      return { liked: true }
    }),
})

export const unlikeSong = defineAction({
  name: "unlike_song",
  title: "收回愛心",
  description:
    "Remove a song (YouTube video id) from the caller's liked songs. Unliking a song that is not liked changes nothing.",
  kind: "mutation",
  input: z.object({ videoId }),
  run: async (actor, input) => {
    await db
      .delete(musicLikes)
      .where(
        and(
          eq(musicLikes.userId, actor.userId),
          eq(musicLikes.videoId, input.videoId)
        )
      )
    return { liked: false }
  },
})

export const listLikedSongs = defineAction({
  name: "list_liked_songs",
  title: "我的愛心歌曲",
  description:
    "The caller's own liked songs, newest like first, each with title, artist, duration and when it was liked. Add one to the queue with add_song and its video id.",
  kind: "query",
  input: z.object({ limit: z.number().int().min(1).max(500).default(100) }),
  run: async (actor, { limit }) => ({
    songs: await db
      .select({
        track: musicTracks,
        likedAt: musicLikes.createdAt,
      })
      .from(musicLikes)
      .innerJoin(musicTracks, eq(musicTracks.videoId, musicLikes.videoId))
      .where(eq(musicLikes.userId, actor.userId))
      .orderBy(desc(musicLikes.createdAt))
      .limit(limit),
  }),
})

// Playlists: a member's own lists of songs. A private one is the owner's
// alone; a public one every member sees and may queue, and only its owner
// changes. Its name is text a member typed, so it never goes into the
// activity feed or a span.

/** Most playlists one member can keep. */
const PLAYLIST_MAX = 50
/** Most songs one playlist can hold. */
const PLAYLIST_SONG_MAX = 500

const playlistId = z.uuid("找不到這份歌單")
const playlistName = z
  .string()
  .trim()
  .min(1, "輸入歌單名稱")
  .max(60, "歌單名稱最多 60 字")
const visibility = z.enum(["private", "public"])

/** The playlist if the member may see it: their own, or a public one. A
 * private playlist of someone else reads as missing, so its id tells
 * nothing. */
async function visiblePlaylist(tx: Tx | typeof db, userId: string, id: string) {
  const [row] = await tx
    .select()
    .from(musicPlaylists)
    .where(eq(musicPlaylists.id, id))
    .limit(1)
  if (!row || (row.ownerId !== userId && row.visibility !== "public"))
    throw new Refusal("找不到這份歌單")
  return row
}

/** The member's own playlist, held for the rest of the transaction so two
 * changes to it take turns. */
async function ownPlaylist(tx: Tx, userId: string, id: string) {
  const row = await visiblePlaylist(tx, userId, id)
  if (row.ownerId !== userId) throw new Refusal("只有建立歌單的人能改它")
  await tx.execute(
    sql`select 1 from ${musicPlaylists} where ${musicPlaylists.id} = ${id} for update`
  )
  return row
}

async function touchPlaylist(tx: Tx, id: string) {
  await tx
    .update(musicPlaylists)
    .set({ updatedAt: new Date() })
    .where(eq(musicPlaylists.id, id))
}

/** A playlist's songs in order. */
async function playlistSongs(tx: Tx | typeof db, id: string) {
  return tx
    .select({
      videoId: musicPlaylistSongs.videoId,
      sort: musicPlaylistSongs.sort,
    })
    .from(musicPlaylistSongs)
    .where(eq(musicPlaylistSongs.playlistId, id))
    .orderBy(asc(musicPlaylistSongs.sort))
}

export const listMusicPlaylists = defineAction({
  name: "list_music_playlists",
  title: "歌單",
  description:
    "Playlists members made: scope=mine lists the caller's own (private and public), scope=public lists the public playlists of other members. Each has id, name, visibility, owner name, song count and when it last changed, most recent first. Open one with get_music_playlist; queue it with queue_music_playlist.",
  kind: "query",
  input: z.object({ scope: z.enum(["mine", "public"]).default("mine") }),
  run: async (actor, { scope }) => ({
    playlists: await db
      .select({
        id: musicPlaylists.id,
        name: musicPlaylists.name,
        visibility: musicPlaylists.visibility,
        owner: user.name,
        count: count(musicPlaylistSongs.videoId),
        updatedAt: musicPlaylists.updatedAt,
      })
      .from(musicPlaylists)
      .innerJoin(user, eq(user.id, musicPlaylists.ownerId))
      .leftJoin(
        musicPlaylistSongs,
        eq(musicPlaylistSongs.playlistId, musicPlaylists.id)
      )
      .where(
        scope === "mine"
          ? eq(musicPlaylists.ownerId, actor.userId)
          : and(
              eq(musicPlaylists.visibility, "public"),
              ne(musicPlaylists.ownerId, actor.userId)
            )
      )
      .groupBy(musicPlaylists.id, user.name)
      .orderBy(desc(musicPlaylists.updatedAt))
      .limit(200),
  }),
})

export const getMusicPlaylist = defineAction({
  name: "get_music_playlist",
  title: "看歌單",
  description:
    "One playlist the caller may see (their own, or a public one): its name, visibility, owner, whether the caller owns it, and its songs in order, each with title, artist, duration and whether the caller liked it.",
  kind: "query",
  input: z.object({ playlistId }),
  run: async (actor, input) => {
    const row = await visiblePlaylist(db, actor.userId, input.playlistId)
    const [[owner], songs] = await Promise.all([
      db.select({ name: user.name }).from(user).where(eq(user.id, row.ownerId)),
      db
        .select({ track: musicTracks })
        .from(musicPlaylistSongs)
        .innerJoin(
          musicTracks,
          eq(musicTracks.videoId, musicPlaylistSongs.videoId)
        )
        .where(eq(musicPlaylistSongs.playlistId, row.id))
        .orderBy(asc(musicPlaylistSongs.sort)),
    ])
    const liked = await likedAmong(
      db,
      actor.userId,
      songs.map(({ track }) => track.videoId)
    )
    return {
      playlist: {
        id: row.id,
        name: row.name,
        visibility: row.visibility,
        owner: owner?.name ?? null,
        mine: row.ownerId === actor.userId,
        updatedAt: row.updatedAt,
      },
      songs: songs.map(({ track }) => ({
        track,
        liked: liked.has(track.videoId),
      })),
    }
  },
})

export const createMusicPlaylist = defineAction({
  name: "create_music_playlist",
  title: "建立歌單",
  description: `Make a playlist owned by the caller. visibility private (default) keeps it to the caller; public lets every member see and queue it. fromLiked=true fills it with the caller's liked songs, newest like first. At most ${PLAYLIST_MAX} playlists per member and ${PLAYLIST_SONG_MAX} songs per playlist.`,
  kind: "mutation",
  additive: true,
  input: z.object({
    name: playlistName,
    visibility: visibility.default("private"),
    fromLiked: z.boolean().default(false),
  }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      // One member's creations take turns, so two at once cannot both pass
      // the cap.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('music_playlists'), hashtext(${actor.userId}))`
      )
      const [{ owned }] = await tx
        .select({ owned: count() })
        .from(musicPlaylists)
        .where(eq(musicPlaylists.ownerId, actor.userId))
      if (owned >= PLAYLIST_MAX)
        throw new Refusal(`最多建立 ${PLAYLIST_MAX} 份歌單`)
      const [row] = await tx
        .insert(musicPlaylists)
        .values({
          ownerId: actor.userId,
          name: input.name,
          visibility: input.visibility,
        })
        .returning({ id: musicPlaylists.id })
      let songs = 0
      if (input.fromLiked) {
        const liked = await tx
          .select({ videoId: musicLikes.videoId })
          .from(musicLikes)
          .where(eq(musicLikes.userId, actor.userId))
          .orderBy(desc(musicLikes.createdAt))
          .limit(PLAYLIST_SONG_MAX)
        if (liked.length)
          await tx.insert(musicPlaylistSongs).values(
            liked.map(({ videoId }, index) => ({
              playlistId: row.id,
              videoId,
              sort: index + 1,
            }))
          )
        songs = liked.length
      }
      return { playlistId: row.id, count: songs }
    }),
})

export const updateMusicPlaylist = defineAction({
  name: "update_music_playlist",
  title: "修改歌單",
  description:
    "Rename the caller's own playlist or switch it between private and public (give either or both).",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    playlistId,
    name: playlistName.optional(),
    visibility: visibility.optional(),
  }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      await ownPlaylist(tx, actor.userId, input.playlistId)
      if (input.name === undefined && input.visibility === undefined)
        throw new Refusal("沒有要改的")
      await tx
        .update(musicPlaylists)
        .set({
          name: input.name,
          visibility: input.visibility,
          updatedAt: new Date(),
        })
        .where(eq(musicPlaylists.id, input.playlistId))
      return { ok: true }
    }),
})

export const deleteMusicPlaylist = defineAction({
  name: "delete_music_playlist",
  title: "刪除歌單",
  description:
    "Delete the caller's own playlist and its song list. Songs already queued from it stay in the queue.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      await ownPlaylist(tx, actor.userId, input.playlistId)
      await tx
        .delete(musicPlaylists)
        .where(eq(musicPlaylists.id, input.playlistId))
      return { ok: true }
    }),
})

export const addToMusicPlaylist = defineAction({
  name: "add_to_music_playlist",
  title: "加進歌單",
  description: `Add a song (same ids as add_song) to the end of the caller's own playlist. A song already in it stays where it is (added=false). At most ${PLAYLIST_SONG_MAX} songs per playlist.`,
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, videoId }),
  run: async (actor, input) => {
    // Checked before asking the song's source, and again under the lock.
    const row = await visiblePlaylist(db, actor.userId, input.playlistId)
    if (row.ownerId !== actor.userId)
      throw new Refusal("只有建立歌單的人能改它")
    const [known] = await db
      .select({ videoId: musicTracks.videoId })
      .from(musicTracks)
      .where(eq(musicTracks.videoId, input.videoId))
      .limit(1)
    const track = known ? null : await trackOf(input.videoId)
    return db.transaction(async (tx) => {
      await ownPlaylist(tx, actor.userId, input.playlistId)
      if (track) await saveTracks(tx, [track])
      const songs = await playlistSongs(tx, input.playlistId)
      if (songs.some((song) => song.videoId === input.videoId))
        return { added: false }
      if (songs.length >= PLAYLIST_SONG_MAX)
        throw new Refusal(`一份歌單最多 ${PLAYLIST_SONG_MAX} 首`)
      await tx.insert(musicPlaylistSongs).values({
        playlistId: input.playlistId,
        videoId: input.videoId,
        sort: (songs.at(-1)?.sort ?? 0) + 1,
      })
      await touchPlaylist(tx, input.playlistId)
      return { added: true }
    })
  },
})

export const removeFromMusicPlaylist = defineAction({
  name: "remove_from_music_playlist",
  title: "移出歌單",
  description:
    "Take a song (by video id) out of the caller's own playlist. Removing a song that is not in it changes nothing.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, videoId }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      await ownPlaylist(tx, actor.userId, input.playlistId)
      const removed = await tx
        .delete(musicPlaylistSongs)
        .where(
          and(
            eq(musicPlaylistSongs.playlistId, input.playlistId),
            eq(musicPlaylistSongs.videoId, input.videoId)
          )
        )
        .returning({ videoId: musicPlaylistSongs.videoId })
      if (removed.length) await touchPlaylist(tx, input.playlistId)
      return { removed: removed.length > 0 }
    }),
})

export const moveInMusicPlaylist = defineAction({
  name: "move_in_music_playlist",
  title: "調整歌單順序",
  description:
    "Move a song in the caller's own playlist so it comes right before the song `before` (a video id in the same playlist), or to the end when `before` is left out.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, videoId, before: videoId.optional() }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      await ownPlaylist(tx, actor.userId, input.playlistId)
      const songs = await playlistSongs(tx, input.playlistId)
      if (!songs.some((song) => song.videoId === input.videoId))
        throw new Refusal("這首不在歌單裡")
      if (input.before === input.videoId) return { ok: true }
      const others = songs.filter((song) => song.videoId !== input.videoId)
      const at = input.before
        ? others.findIndex((song) => song.videoId === input.before)
        : others.length
      if (at < 0) throw new Refusal("要排在前面的那首不在歌單裡")
      const prev = others[at - 1]?.sort
      const next = others[at]?.sort
      let sort =
        prev === undefined
          ? (next ?? 0) - 1
          : next === undefined
            ? prev + 1
            : (prev + next) / 2
      // Halving runs out after enough moves into one gap: number them again.
      if (prev !== undefined && next !== undefined && next - prev < 1e-6) {
        others.splice(at, 0, { videoId: input.videoId, sort: 0 })
        for (const [index, song] of others.entries())
          await tx
            .update(musicPlaylistSongs)
            .set({ sort: index + 1 })
            .where(
              and(
                eq(musicPlaylistSongs.playlistId, input.playlistId),
                eq(musicPlaylistSongs.videoId, song.videoId)
              )
            )
        sort = at + 1
      }
      await tx
        .update(musicPlaylistSongs)
        .set({ sort })
        .where(
          and(
            eq(musicPlaylistSongs.playlistId, input.playlistId),
            eq(musicPlaylistSongs.videoId, input.videoId)
          )
        )
      await touchPlaylist(tx, input.playlistId)
      return { ok: true }
    }),
})

export const queueMusicPlaylist = defineAction({
  name: "queue_music_playlist",
  title: "播放歌單",
  description: `Queue every song of a playlist the caller may see (their own or a public one) at the end, in the playlist's order or shuffled (shuffle=true), at most ${PLAYLIST_LIMIT}. Songs already in the queue are skipped. Waiting recommendations give way.`,
  kind: "mutation",
  input: z.object({ playlistId, shuffle: z.boolean().default(false) }),
  run: async (actor, input) => {
    const row = await visiblePlaylist(db, actor.userId, input.playlistId)
    const songs = (await playlistSongs(db, row.id)).map((song) => song.videoId)
    if (!songs.length) throw new Refusal("這份歌單是空的")
    if (input.shuffle)
      for (let i = songs.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[songs[i], songs[j]] = [songs[j], songs[i]]
      }
    const picked = songs.slice(0, PLAYLIST_LIMIT)
    return withQueue(async (tx) => {
      await dropRecommendations(tx)
      let { end } = await sortKeys(tx)
      let added = 0
      for (const id of picked) {
        if (await liveItemOf(tx, id)) continue
        await tx.insert(musicQueueItems).values({
          videoId: id,
          sort: end++,
          addedBy: actor.userId,
          playlistId: `portal:${row.id}`,
        })
        added++
      }
      await logActivity(tx, {
        userId: actor.userId,
        kind: "playlist",
        detail: { count: added },
      })
      return { added, total: songs.length }
    })
  },
})
