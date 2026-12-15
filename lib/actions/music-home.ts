// The music home page: rows to browse, each read in one query. Songs a
// member picked count; recommendations (added_as auto) do not.
import { sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { playlistsOf } from "@/lib/actions/music-playlists"
import { db } from "@/lib/db"
import type { Track } from "@/lib/youtube"

/** Songs per row. */
const ROW = 24
/** A card swipe counts as being in the lab for this long. */
export const PRESENT_HOURS = 4
/** Songs each person brings to the lab mix. */
const PER_PERSON = 12

const track = sql`json_build_object('videoId', t.video_id, 'title', t.title, 'artist', t.artist, 'durationS', t.duration_s, 'thumbnail', t.thumbnail)`
// A song whose title never arrived shows its id; leave it out of rows.
const named = sql`t.title <> t.video_id`

/** Liked songs, newest like first, then the songs the member picked most. */
async function favorites(userId: string) {
  const { rows } = await db.execute<{ track: Track }>(sql`
    with liked as (
      select video_id, created_at from music_likes where user_id = ${userId}
    ), picked as (
      select video_id, count(*) as n, max(created_at) as last
      from music_queue_items
      where added_by = ${userId} and added_as <> 'auto'
        and video_id not in (select video_id from liked)
      group by video_id
    ), ranked as (
      select video_id, 0 as tier, 0::bigint as n, created_at as last from liked
      union all
      select video_id, 1, n, last from picked
    )
    select ${track} as track
    from ranked r join music_tracks t using (video_id)
    where ${named}
    order by r.tier, r.n desc, r.last desc
    limit ${ROW}`)
  return rows.map((r) => r.track)
}

/** Songs picked by members who picked the same songs as this one, which
 * this member has not picked or liked. */
async function recommended(userId: string) {
  const { rows } = await db.execute<{ track: Track }>(sql`
    with picks as (
      select added_by, video_id, created_at from music_queue_items
      where added_as <> 'auto' and added_by is not null
    ), mine as (
      select video_id from picks where added_by = ${userId}
      union select video_id from music_likes where user_id = ${userId}
    ), near as (
      select distinct added_by from picks
      where video_id in (select video_id from mine) and added_by <> ${userId}
    ), counted as (
      select video_id, count(distinct added_by) as people, max(created_at) as last
      from picks
      where added_by in (select added_by from near)
        and video_id not in (select video_id from mine)
        and video_id not like 'twitch:%'
        and video_id not like 'clip:%'
      group by video_id
    )
    select ${track} as track
    from counted c join music_tracks t using (video_id)
    where ${named}
    order by c.people desc, c.last desc
    limit ${ROW}`)
  return rows.map((r) => r.track)
}

/** What members picked and heard in the last 7 days, by how many picked it. */
async function recent() {
  const { rows } = await db.execute<{ track: Track; people: number }>(sql`
    with heard as (
      select video_id, count(distinct added_by)::int as people, count(*) as n,
        max(coalesce(started_at, created_at)) as last
      from music_queue_items
      where added_as <> 'auto' and added_by is not null
        and status in ('done', 'playing')
        and created_at > now() - interval '7 days'
      group by video_id
    )
    select ${track} as track, h.people
    from heard h join music_tracks t using (video_id)
    where ${named}
    order by h.people desc, h.n desc, h.last desc
    limit ${ROW}`)
  return rows.map((r) => r.track)
}

/** Who is in the lab (a card swipe in the last PRESENT_HOURS) and a mix of
 * their favorites: likes first, then what each picked most in 90 days,
 * taking turns person by person. */
async function lab() {
  const { rows: people } = await db.execute<{ id: string; name: string }>(sql`
    select u.id, u.name
    from users u
    join (
      select user_id, max(at) as last from door_events
      where source = 'card' and ok and user_id is not null
        and at > now() - make_interval(hours => ${PRESENT_HOURS})
      group by user_id
    ) d on d.user_id = u.id
    order by d.last`)
  if (!people.length) return { people, songs: [] }
  const ids = sql.join(
    people.map((p) => sql`${p.id}::uuid`),
    sql`, `
  )
  const { rows } = await db.execute<{ track: Track; by: string }>(sql`
    with people as (
      select id, ord from unnest(array[${ids}]) with ordinality as p(id, ord)
    ), scored as (
      select p.id, p.ord, x.video_id, x.score,
        row_number() over (partition by p.id order by x.score desc, x.last desc) as rn
      from people p
      cross join lateral (
        select video_id, sum(s) as score, max(at) as last from (
          select video_id, 5 as s, created_at as at from music_likes where user_id = p.id
          union all
          select video_id, 1, created_at from music_queue_items
          where added_by = p.id and added_as <> 'auto'
            and created_at > now() - interval '90 days'
        ) z
        where video_id not like 'twitch:%'
          and video_id not like 'clip:%'
        group by video_id
        order by 2 desc, 3 desc
        limit ${PER_PERSON}
      ) x
    ), first as (
      select distinct on (video_id) video_id, id, ord, rn from scored
      order by video_id, rn, ord
    )
    select ${track} as track, f.id as by
    from first f join music_tracks t using (video_id)
    where ${named}
    order by f.rn, f.ord
    limit ${ROW + 6}`)
  const name = new Map(people.map((p) => [p.id, p.name]))
  return {
    people,
    songs: rows.map((r) => ({
      track: r.track,
      by: { id: r.by, name: name.get(r.by) ?? "" },
    })),
  }
}

export const musicHome = defineAction({
  name: "music_home",
  title: "點歌首頁",
  description: `The rows of the music home page for the caller: favorites (liked songs first, then the songs they picked most), their own playlists, recommended (what members who picked the same songs also picked), recent (what members picked in the last 7 days, by how many), and lab: who is in the lab now (a card swipe in the last ${PRESENT_HOURS} hours, no times) with a mix of their favorites. Queue a song with add_song, a playlist with queue_playlist.`,
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [fav, playlists, rec, heard, now] = await Promise.all([
      favorites(actor.userId),
      playlistsOf(actor.userId, ROW),
      recommended(actor.userId),
      recent(),
      lab(),
    ])
    return {
      favorites: fav,
      playlists,
      recommended: rec,
      recent: heard,
      lab: now,
    }
  },
})
