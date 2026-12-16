// Moves what the voice Stanny remembers about each member from the Mac
// Studio's JSON files (~/stanny-data/memory/<username>.json) into the
// portal (issue 596), once, in one transaction. A file whose name is no
// portal username, and a member who already has memory here, are skipped
// and named. It prints usernames and counts, never what a file says.
//
//   DATABASE_URL=postgres://... bun scripts/stanny-memory-import.ts <dir> [--dry-run]
//
// The files stay where they are: they are the way back until the voice
// Stanny writes to the portal, and go stale after that.
import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"

import { Pool, type PoolClient } from "pg"

type File = {
  facts?: { fact?: unknown; importance?: unknown; at?: unknown }[]
  episodes?: { at?: unknown; summary?: unknown }[]
  digests?: {
    level?: unknown
    key?: unknown
    text?: unknown
    rolled?: unknown
  }[]
  reflection?: { at?: unknown; text?: unknown }
  bond?: Record<string, unknown>
}

export type Moved = {
  username: string
  facts: number
  episodes: number
  digests: number
  reflection: boolean
  bond: boolean
  /** Entries that break a table rule (empty, too long, a bad key). */
  dropped: number
}

export type Report = {
  moved: Moved[]
  /** A file named for nobody in the portal. */
  unknown: string[]
  /** A member who already has memory here. */
  already: string[]
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (v: unknown) =>
  typeof v === "string" && DAY.test(v) && !Number.isNaN(Date.parse(v))
    ? v
    : null
const text = (v: unknown, max: number) =>
  typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max
    ? v.trim()
    : null

async function moveOne(
  tx: PoolClient,
  userId: string,
  username: string,
  f: File
): Promise<Moved> {
  const moved: Moved = {
    username,
    facts: 0,
    episodes: 0,
    digests: 0,
    reflection: false,
    bond: false,
    dropped: 0,
  }
  for (const fact of f.facts ?? []) {
    const body = text(fact.fact, 300)
    if (!body) {
      moved.dropped++
      continue
    }
    const importance = Math.min(5, Math.max(1, Number(fact.importance) || 3))
    await tx.query(
      `insert into stanny_facts (user_id, fact, importance, public, created_at)
       values ($1, $2, $3, false, coalesce($4::date, now()::date)::timestamp at time zone 'Asia/Taipei' + interval '12 hours')`,
      [userId, body, importance, day(fact.at)]
    )
    moved.facts++
  }
  // Episodes keep their day; created_at keeps their order within it.
  let order = 0
  for (const e of f.episodes ?? []) {
    const summary = text(e.summary, 1000)
    const on = day(e.at)
    if (!summary || !on) {
      moved.dropped++
      continue
    }
    await tx.query(
      `insert into stanny_episodes (user_id, surface, summary, day, created_at)
       values ($1, 'voice', $2, $3, $3::date::timestamp at time zone 'Asia/Taipei' + make_interval(secs => $4))`,
      [userId, summary, on, order++]
    )
    moved.episodes++
  }
  for (const d of f.digests ?? []) {
    const body = text(d.text, 1000)
    const key = typeof d.key === "string" ? d.key : ""
    const ok =
      (d.level === "week" && DAY.test(key)) ||
      (d.level === "month" && /^\d{4}-\d{2}$/.test(key))
    if (!body || !ok) {
      moved.dropped++
      continue
    }
    await tx.query(
      `insert into stanny_digests (user_id, level, key, text, rolled)
       values ($1, $2, $3, $4, $5)
       on conflict (user_id, level, key) do nothing`,
      [userId, d.level, key, body, d.rolled === true]
    )
    moved.digests++
  }
  const reflection = text(f.reflection?.text, 2000)
  const bond =
    f.bond && typeof f.bond === "object" && Object.keys(f.bond).length
      ? f.bond
      : null
  if (reflection || bond) {
    await tx.query(
      `insert into stanny_profiles (user_id, reflection, reflected_at, bond)
       values ($1, $2, case when $2::text is null then null else coalesce($3::date, now()::date)::timestamp at time zone 'Asia/Taipei' end, $4)`,
      [userId, reflection, day(f.reflection?.at), JSON.stringify(bond ?? {})]
    )
    moved.reflection = !!reflection
    moved.bond = !!bond
  }
  return moved
}

export async function importMemory(
  pool: Pool,
  dir: string,
  { dryRun = false }: { dryRun?: boolean } = {}
): Promise<Report> {
  const names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort()
  const report: Report = { moved: [], unknown: [], already: [] }
  const tx = await pool.connect()
  try {
    await tx.query("begin")
    for (const name of names) {
      const username = name.slice(0, -".json".length)
      const { rows } = await tx.query<{ id: string; has: boolean }>(
        `select u.id, (
           exists (select 1 from stanny_facts where user_id = u.id)
           or exists (select 1 from stanny_episodes where user_id = u.id)
           or exists (select 1 from stanny_digests where user_id = u.id)
           or exists (select 1 from stanny_profiles where user_id = u.id)
         ) as has
         from users u where u.username = $1`,
        [username]
      )
      if (!rows[0]) {
        report.unknown.push(username)
        continue
      }
      if (rows[0].has) {
        report.already.push(username)
        continue
      }
      const raw = JSON.parse(await readFile(join(dir, name), "utf8"))
      const file: File = Array.isArray(raw) ? { facts: raw } : raw
      report.moved.push(await moveOne(tx, rows[0].id, username, file))
    }
    await tx.query(dryRun ? "rollback" : "commit")
  } catch (error) {
    await tx.query("rollback")
    throw error
  } finally {
    tx.release()
  }
  return report
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) {
    console.error(
      "usage: bun scripts/stanny-memory-import.ts <dir> [--dry-run]"
    )
    process.exit(2)
  }
  const dryRun = process.argv.includes("--dry-run")
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const report = await importMemory(pool, dir, { dryRun })
  for (const m of report.moved)
    console.log(
      `${m.username}: facts ${m.facts}, episodes ${m.episodes}, digests ${m.digests}, reflection ${m.reflection ? "yes" : "no"}, bond ${m.bond ? "yes" : "no"}, dropped ${m.dropped}`
    )
  console.log(`unknown: ${report.unknown.join(" ") || "none"}`)
  console.log(`already here: ${report.already.join(" ") || "none"}`)
  console.log(dryRun ? "dry run: rolled back" : "committed")
  await pool.end()
}
