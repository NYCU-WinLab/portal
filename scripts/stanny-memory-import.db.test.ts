import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Pool } from "pg"

import { importMemory } from "./stanny-memory-import"

// Moving Stanny's memory files into the portal (issue 596), against a real,
// migrated Postgres named by INBOX_TEST_DATABASE_URL; skipped without one.
// The files are made up here: no member's memory leaves the Mac Studio for a test.
const url = process.env.INBOX_TEST_DATABASE_URL
const TAG = `smimp${randomBytes(3).toString("hex")}`
const pool = url ? new Pool({ connectionString: url }) : null
let dir = ""
const ids: Record<string, string> = {}

const file = {
  facts: [
    { id: "a1b2c3", fact: "他在做 5G 排程", importance: 5, at: "2026-11-20" },
    { id: "d4e5f6", fact: "", importance: 3, at: "2026-11-21" },
  ],
  episodes: [
    { at: "2026-11-20", summary: "聊了口試" },
    { at: "2026-11-20", summary: "又聊了貓" },
    { at: "not a day", summary: "壞掉的日期" },
  ],
  digests: [
    { level: "week", key: "2026-11-02", text: "那週聊論文", rolled: true },
  ],
  reflection: { at: "2026-11-21", text: "他最近很忙" },
  bond: { points: 9, seen_tier: 1, board: true, name: "測試" },
}

beforeAll(async () => {
  if (!pool) return
  for (const key of ["alice", "bob"]) {
    const { rows } = await pool.query<{ id: string }>(
      `insert into users (name, username, email, email_verified)
       values ($1, $2, $3, true) returning id`,
      [`${TAG}${key}`, `${TAG}-${key}`, `${key}@${TAG}.test`]
    )
    ids[key] = rows[0].id
  }
  dir = await mkdtemp(join(tmpdir(), "stanny-import-"))
  await writeFile(join(dir, `${TAG}-alice.json`), JSON.stringify(file))
  await writeFile(join(dir, `${TAG}-nobody.json`), JSON.stringify(file))
  // The first format: a bare list of facts.
  await writeFile(
    join(dir, `${TAG}-bob.json`),
    JSON.stringify([
      { id: "x", fact: "舊格式的事", importance: 2, at: "2026-10-01" },
    ])
  )
})

afterAll(async () => {
  if (!pool) return
  await pool.query(`delete from users where username like $1`, [`${TAG}-%`])
  await pool.end()
  if (dir) await rm(dir, { recursive: true })
})

const mine = (r: Awaited<ReturnType<typeof importMemory>>) => ({
  moved: r.moved.filter((m) => m.username.startsWith(TAG)),
  unknown: r.unknown.filter((u) => u.startsWith(TAG)),
  already: r.already.filter((u) => u.startsWith(TAG)),
})

test.skipIf(!url)("a dry run writes nothing", async () => {
  const r = mine(await importMemory(pool!, dir, { dryRun: true }))
  expect(r.moved.map((m) => m.username).sort()).toEqual([
    `${TAG}-alice`,
    `${TAG}-bob`,
  ])
  const { rows } = await pool!.query(
    `select count(*)::int n from stanny_facts where user_id = any($1)`,
    [Object.values(ids)]
  )
  expect(rows[0].n).toBe(0)
})

test.skipIf(!url)(
  "moves each member's file once, keeping days and order",
  async () => {
    const r = mine(await importMemory(pool!, dir))
    expect(r.unknown).toEqual([`${TAG}-nobody`])
    const alice = r.moved.find((m) => m.username === `${TAG}-alice`)!
    expect(alice).toEqual({
      username: `${TAG}-alice`,
      facts: 1,
      episodes: 2,
      digests: 1,
      reflection: true,
      bond: true,
      dropped: 2,
    })
    const facts = await pool!.query(
      `select fact, importance, public, (created_at at time zone 'Asia/Taipei')::date::text as day
     from stanny_facts where user_id = $1`,
      [ids.alice]
    )
    expect(facts.rows).toEqual([
      {
        fact: "他在做 5G 排程",
        importance: 5,
        public: false,
        day: "2026-11-20",
      },
    ])
    const episodes = await pool!.query(
      `select summary, surface, day::text as day from stanny_episodes where user_id = $1 order by created_at`,
      [ids.alice]
    )
    expect(episodes.rows).toEqual([
      { summary: "聊了口試", surface: "voice", day: "2026-11-20" },
      { summary: "又聊了貓", surface: "voice", day: "2026-11-20" },
    ])
    const profile = await pool!.query(
      `select reflection, (reflected_at at time zone 'Asia/Taipei')::date::text as day, bond
     from stanny_profiles where user_id = $1`,
      [ids.alice]
    )
    expect(profile.rows[0]).toEqual({
      reflection: "他最近很忙",
      day: "2026-11-21",
      bond: file.bond,
    })
    const bob = await pool!.query(
      `select fact from stanny_facts where user_id = $1`,
      [ids.bob]
    )
    expect(bob.rows).toEqual([{ fact: "舊格式的事" }])
  }
)

test.skipIf(!url)(
  "a member who already has memory here is left alone",
  async () => {
    const r = mine(await importMemory(pool!, dir))
    expect(r.moved).toEqual([])
    expect(r.already.sort()).toEqual([`${TAG}-alice`, `${TAG}-bob`])
    const { rows } = await pool!.query(
      `select count(*)::int n from stanny_episodes where user_id = $1`,
      [ids.alice]
    )
    expect(rows[0].n).toBe(2)
  }
)
