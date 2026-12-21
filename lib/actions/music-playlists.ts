// A member's own playlists, queued whole with queue_playlist. A private one
// is seen by its owner only; a public one by every member, who may queue it,
// and only its owner changes it. A song is saved in music_tracks before it
// joins one.
import { and, asc, desc, eq, inArray, ne, type SQL, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction, Refusal } from "@/lib/actions/define"
import { trackOf, videoId } from "@/lib/actions/music"
import {
  dropRecommendations,
  likedAmong,
  liveItemOf,
  logActivity,
  saveTracks,
  sortKeys,
  type Tx,
  withQueue,
} from "@/lib/actions/music-queue"
import { db } from "@/lib/db"
import {
  musicPlaylistItems,
  musicPlaylists,
  musicQueueItems,
  musicTracks,
  user,
} from "@/lib/db/schema"
import { getPlaylist, parseLink, type Track } from "@/lib/youtube"

/** Most playlists one member keeps. */
const PLAYLIST_MAX = 100
/** Most songs in one playlist. */
const SONG_MAX = 500

const playlistId = z.uuid("找不到這個歌單")
const title = z.string().trim().min(1, "歌單要有名稱").max(100)
const visibility = z.enum(["private", "public"])

/** A playlist the caller may see: their own, or a public one. Someone else's
 * private playlist reads as missing, so its id tells nothing. */
async function visiblePlaylist(tx: Tx | typeof db, userId: string, id: string) {
  const [row] = await tx
    .select()
    .from(musicPlaylists)
    .where(eq(musicPlaylists.id, id))
    .limit(1)
  if (!row || (row.ownerId !== userId && row.visibility !== "public"))
    throw new Refusal("找不到這個歌單")
  return row
}

/** The caller's own playlist, or a refusal. */
async function ownPlaylist(tx: Tx | typeof db, userId: string, id: string) {
  const row = await visiblePlaylist(tx, userId, id)
  if (row.ownerId !== userId) throw new Refusal("只有建立歌單的人能改它")
  return row
}

/** The songs of these ids in the order given, fetched from their source when
 * the lab has not seen them yet. */
async function tracksOf(tx: Tx, ids: string[]): Promise<Track[]> {
  if (!ids.length) return []
  const known = await tx
    .select()
    .from(musicTracks)
    .where(inArray(musicTracks.videoId, ids))
  const have = new Set(known.map((t) => t.videoId))
  const fetched = await Promise.all(
    ids.filter((id) => !have.has(id)).map((id) => trackOf(id))
  )
  await saveTracks(tx, fetched)
  const byId = new Map([...known, ...fetched].map((t) => [t.videoId, t]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** Appends songs not in the playlist yet, in the order given. */
async function appendSongs(tx: Tx, id: string, ids: string[]) {
  const [row] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      max: sql<number | null>`max(${musicPlaylistItems.sort})`,
    })
    .from(musicPlaylistItems)
    .where(eq(musicPlaylistItems.playlistId, id))
  const fresh = [...new Set(ids)]
  if (row.count + fresh.length > SONG_MAX)
    throw new Refusal(`一個歌單最多 ${SONG_MAX} 首`)
  let sort = (row.max ?? 0) + 1
  const added = await tx
    .insert(musicPlaylistItems)
    .values(fresh.map((videoId) => ({ playlistId: id, videoId, sort: sort++ })))
    .onConflictDoNothing()
    .returning({ videoId: musicPlaylistItems.videoId })
  await tx
    .update(musicPlaylists)
    .set({ updatedAt: new Date() })
    .where(eq(musicPlaylists.id, id))
  return added.length
}

/** The caller's playlists, newest change first, with a count and up to four
 * covers each. */
export async function playlistsOf(userId: string, limit = PLAYLIST_MAX) {
  return cards(eq(musicPlaylists.ownerId, userId), limit)
}

/** Other members' public playlists, newest change first, with who made each. */
export async function publicPlaylistsOf(userId: string, limit = PLAYLIST_MAX) {
  return cards(
    and(
      eq(musicPlaylists.visibility, "public"),
      ne(musicPlaylists.ownerId, userId)
    ),
    limit
  )
}

async function cards(where: SQL | undefined, limit: number) {
  const rows = await db
    .select({
      id: musicPlaylists.id,
      title: musicPlaylists.title,
      visibility: musicPlaylists.visibility,
      owner: user.name,
      updatedAt: musicPlaylists.updatedAt,
      count: sql<number>`count(${musicPlaylistItems.videoId})::int`,
      covers: sql<
        (string | null)[] | null
      >`(array_agg(${musicTracks.thumbnail} order by ${musicPlaylistItems.sort}) filter (where ${musicTracks.thumbnail} is not null))[1:4]`,
    })
    .from(musicPlaylists)
    .leftJoin(
      musicPlaylistItems,
      eq(musicPlaylistItems.playlistId, musicPlaylists.id)
    )
    .leftJoin(musicTracks, eq(musicTracks.videoId, musicPlaylistItems.videoId))
    .innerJoin(user, eq(user.id, musicPlaylists.ownerId))
    .where(where)
    .groupBy(musicPlaylists.id, user.name)
    .orderBy(desc(musicPlaylists.updatedAt))
    .limit(limit)
  return rows.map((row) => ({
    ...row,
    covers: (row.covers ?? []).filter((c): c is string => !!c),
  }))
}

export const listPlaylists = defineAction({
  name: "list_playlists",
  title: "我的歌單",
  description:
    "The caller's own playlists (playlists) and other members' public ones (shared), most recently changed first: id, title, visibility (private or public), owner's name, how many songs and up to four cover images. Anyone may queue a public playlist; only its owner changes it.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => ({
    playlists: await playlistsOf(actor.userId),
    shared: await publicPlaylistsOf(actor.userId),
  }),
})

export const getPlaylistSongs = defineAction({
  name: "get_playlist",
  title: "歌單內容",
  description:
    "A playlist the caller may see (their own or a public one) with its songs in order, each with title, artist, duration and whether the caller liked it; mine says whether the caller owns it. Queue it whole with queue_playlist.",
  kind: "query",
  input: z.object({ playlistId }),
  run: async (actor, input) => {
    const playlist = await visiblePlaylist(db, actor.userId, input.playlistId)
    const [owner] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, playlist.ownerId))
    const songs = await db
      .select({ track: musicTracks })
      .from(musicPlaylistItems)
      .innerJoin(
        musicTracks,
        eq(musicTracks.videoId, musicPlaylistItems.videoId)
      )
      .where(eq(musicPlaylistItems.playlistId, playlist.id))
      .orderBy(asc(musicPlaylistItems.sort))
    const liked = await likedAmong(
      db,
      actor.userId,
      songs.map((s) => s.track.videoId)
    )
    return {
      playlist: {
        id: playlist.id,
        title: playlist.title,
        source: playlist.source,
        visibility: playlist.visibility,
        owner: owner?.name ?? null,
        mine: playlist.ownerId === actor.userId,
      },
      songs: songs.map(({ track }) => ({
        track,
        liked: liked.has(track.videoId),
      })),
    }
  },
  card: {
    kind: "playlist",
    path: "/music/playlists/:id",
    input: (playlistId) => ({ playlistId }),
    render: ({ playlist, songs }) => ({
      title: playlist.title,
      detail: `${playlist.owner ?? "已離開的成員"}，${songs.length} 首`,
      thumb: songs[0]?.track.thumbnail ?? undefined,
    }),
  },
})

export const createPlaylist = defineAction({
  name: "create_playlist",
  title: "建立歌單",
  description: `Make a playlist of the caller's own. Give a title, and optionally the songs to start with (video ids, as add_song takes them) or a YouTube / YouTube Music playlist link or id to copy; a copy takes YouTube's title when none is given. visibility is private (default, only the caller sees it) or public (every member sees and may queue it). At most ${PLAYLIST_MAX} playlists per member and ${SONG_MAX} songs each.`,
  kind: "mutation",
  additive: true,
  input: z
    .object({
      title: title.optional(),
      videoIds: z.array(videoId).max(SONG_MAX).default([]),
      youtube: z.string().trim().min(1).max(300).optional(),
      visibility: visibility.default("private"),
    })
    .refine((input) => input.title || input.youtube, "歌單要有名稱"),
  run: async (actor, input) => {
    let copied: { id: string; title: string; tracks: Track[] } | null = null
    if (input.youtube) {
      const link = parseLink(input.youtube)
      const id =
        link?.kind === "playlist"
          ? link.playlistId
          : /^[\w-]{10,}$/.test(input.youtube)
            ? input.youtube
            : null
      if (!id) throw new Refusal("不是 YouTube 歌單連結")
      const list = await getPlaylist(id)
      if (!list.tracks.length) throw new Refusal("這個歌單是空的或看不到")
      copied = { id, title: list.title, tracks: list.tracks }
    }
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('music_playlists'), hashtext(${actor.userId}))`
      )
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(musicPlaylists)
        .where(eq(musicPlaylists.ownerId, actor.userId))
      if (count >= PLAYLIST_MAX)
        throw new Refusal(`最多 ${PLAYLIST_MAX} 個歌單`)
      const [playlist] = await tx
        .insert(musicPlaylists)
        .values({
          ownerId: actor.userId,
          title: input.title ?? copied!.title,
          source: copied?.id ?? null,
          visibility: input.visibility,
        })
        .returning({ id: musicPlaylists.id, title: musicPlaylists.title })
      if (copied) await saveTracks(tx, copied.tracks)
      const songs = [
        ...(copied?.tracks.map((t) => t.videoId) ?? []),
        ...(await tracksOf(tx, input.videoIds)).map((t) => t.videoId),
      ]
      const added = songs.length ? await appendSongs(tx, playlist.id, songs) : 0
      return { playlistId: playlist.id, title: playlist.title, songs: added }
    })
  },
})

export const renamePlaylist = defineAction({
  name: "rename_playlist",
  title: "歌單改名",
  description:
    "Rename one of the caller's playlists (id from list_playlists). Its songs and their order stay as they are.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, title }),
  run: async (actor, input) => {
    await ownPlaylist(db, actor.userId, input.playlistId)
    await db
      .update(musicPlaylists)
      .set({ title: input.title, updatedAt: new Date() })
      .where(eq(musicPlaylists.id, input.playlistId))
    return { playlistId: input.playlistId, title: input.title }
  },
})

export const setPlaylistVisibility = defineAction({
  name: "set_playlist_visibility",
  title: "公開或隱藏歌單",
  description:
    "Make one of the caller's playlists public (every member sees it and may queue it, only the caller changes it) or private (only the caller sees it).",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, visibility }),
  run: async (actor, input) => {
    await ownPlaylist(db, actor.userId, input.playlistId)
    await db
      .update(musicPlaylists)
      .set({ visibility: input.visibility, updatedAt: new Date() })
      .where(eq(musicPlaylists.id, input.playlistId))
    return { playlistId: input.playlistId, visibility: input.visibility }
  },
})

export const movePlaylistSong = defineAction({
  name: "move_in_playlist",
  title: "調整歌單順序",
  description:
    "Move a song (video id) in one of the caller's playlists so it comes right before the song `before` (a video id in the same playlist), or to the end when `before` is left out.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, videoId, before: videoId.optional() }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      const playlist = await ownPlaylist(tx, actor.userId, input.playlistId)
      await tx.execute(
        sql`select 1 from ${musicPlaylists} where id = ${playlist.id} for update`
      )
      const songs = await tx
        .select({
          videoId: musicPlaylistItems.videoId,
          sort: musicPlaylistItems.sort,
        })
        .from(musicPlaylistItems)
        .where(eq(musicPlaylistItems.playlistId, playlist.id))
        .orderBy(asc(musicPlaylistItems.sort))
      if (!songs.some((song) => song.videoId === input.videoId))
        throw new Refusal("這首不在歌單裡")
      if (input.before === input.videoId) return { moved: false }
      const others = songs.filter((song) => song.videoId !== input.videoId)
      const at = input.before
        ? others.findIndex((song) => song.videoId === input.before)
        : others.length
      if (at < 0) throw new Refusal("要排在前面的那首不在歌單裡")
      const setSort = (id: string, sort: number) =>
        tx
          .update(musicPlaylistItems)
          .set({ sort })
          .where(
            and(
              eq(musicPlaylistItems.playlistId, playlist.id),
              eq(musicPlaylistItems.videoId, id)
            )
          )
      const prev = others[at - 1]?.sort
      const next = others[at]?.sort
      if (prev !== undefined && next !== undefined && next - prev < 1e-6) {
        // Halving runs out after enough moves into one gap: number them again.
        others.splice(at, 0, { videoId: input.videoId, sort: 0 })
        for (const [index, song] of others.entries())
          await setSort(song.videoId, index + 1)
      } else {
        await setSort(
          input.videoId,
          prev === undefined
            ? (next ?? 1) - 1
            : next === undefined
              ? prev + 1
              : (prev + next) / 2
        )
      }
      await tx
        .update(musicPlaylists)
        .set({ updatedAt: new Date() })
        .where(eq(musicPlaylists.id, playlist.id))
      return { moved: true }
    }),
})

export const deletePlaylist = defineAction({
  name: "delete_playlist",
  title: "刪除歌單",
  description:
    "Delete one of the caller's playlists. Its songs stay in the queue and in likes; only the list goes.",
  kind: "mutation",
  confirm: true,
  input: z.object({ playlistId }),
  run: async (actor, input) => {
    await ownPlaylist(db, actor.userId, input.playlistId)
    await db
      .delete(musicPlaylists)
      .where(eq(musicPlaylists.id, input.playlistId))
    return { deleted: true }
  },
})

export const addToPlaylist = defineAction({
  name: "add_to_playlist",
  title: "加進歌單",
  description: `Add a song (video id, as add_song takes it) to the end of one of the caller's playlists. A song already in it stays where it is. At most ${SONG_MAX} songs per playlist.`,
  kind: "mutation",
  additive: true,
  idempotent: true,
  input: z.object({ playlistId, videoId }),
  run: async (actor, input) =>
    db.transaction(async (tx) => {
      const playlist = await ownPlaylist(tx, actor.userId, input.playlistId)
      await tx.execute(
        sql`select 1 from ${musicPlaylists} where id = ${playlist.id} for update`
      )
      await tracksOf(tx, [input.videoId])
      const added = await appendSongs(tx, playlist.id, [input.videoId])
      return { added: added > 0, title: playlist.title }
    }),
})

export const removeFromPlaylist = defineAction({
  name: "remove_from_playlist",
  title: "移出歌單",
  description:
    "Take a song (video id) out of one of the caller's playlists. Taking out a song that is not in it changes nothing.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ playlistId, videoId }),
  run: async (actor, input) => {
    await ownPlaylist(db, actor.userId, input.playlistId)
    await db
      .delete(musicPlaylistItems)
      .where(
        and(
          eq(musicPlaylistItems.playlistId, input.playlistId),
          eq(musicPlaylistItems.videoId, input.videoId)
        )
      )
    return { removed: true }
  },
})

export const queuePlaylist = defineAction({
  name: "queue_playlist",
  title: "整張加入佇列",
  description:
    "Queue every song of a playlist the caller may see (their own or a public one) at the end, in the playlist's order, or in random order with shuffle. Songs already in the queue are skipped. Waiting recommendations (added_as auto) give way and are taken out.",
  kind: "mutation",
  input: z.object({ playlistId, shuffle: z.boolean().default(false) }),
  run: async (actor, input) => {
    const playlist = await visiblePlaylist(db, actor.userId, input.playlistId)
    const songs = await db
      .select({ videoId: musicPlaylistItems.videoId })
      .from(musicPlaylistItems)
      .where(eq(musicPlaylistItems.playlistId, playlist.id))
      .orderBy(asc(musicPlaylistItems.sort))
    if (!songs.length) throw new Refusal("這個歌單是空的")
    if (input.shuffle)
      for (let i = songs.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[songs[i], songs[j]] = [songs[j], songs[i]]
      }
    return withQueue(async (tx) => {
      await dropRecommendations(tx)
      let { end } = await sortKeys(tx)
      let added = 0
      for (const { videoId } of songs) {
        if (await liveItemOf(tx, videoId)) continue
        await tx.insert(musicQueueItems).values({
          videoId,
          sort: end++,
          addedBy: actor.userId,
          playlistId: playlist.id,
        })
        added++
      }
      await logActivity(tx, {
        userId: actor.userId,
        kind: "playlist",
        detail: { count: added, title: playlist.title },
      })
      return { added, total: songs.length, title: playlist.title }
    })
  },
})
