import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes, randomUUID } from "node:crypto"

// Cards in messages (issue 662) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Keycloak is stubbed.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_URL = "https://portal.test"

const TAG = `cdtest${randomBytes(3).toString("hex")}`

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    realmAccounts: async () => [],
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const cards = await import("@/lib/actions/cards")
const lists = await import("@/lib/actions/music-playlists")
const { bodyOrFiles } = await import("@/lib/actions/chat-body")

type Actor = { userId: string; via: "web" }
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>

let channel = ""
let photo = ""
let playlist = ""
const SECRET = `${TAG} 只有我的歌單`

const send = async (input: object) =>
  (
    await run<{ message_id: string }>(ch.sendChatMessage, web.alice, {
      channel_id: channel,
      ...input,
    })
  ).message_id
const read = async (id: string, actor = web.bob) => {
  const { messages } = await run<{
    messages: { id: string; body: string; refs: unknown[] }[]
  }>(ch.listMessages, actor, { channel_id: channel })
  return messages.find((m) => m.id === id)!
}

beforeAll(async () => {
  if (!url) return
  for (const key of ["alice", "bob"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: `${TAG}-${key}`,
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
  channel = (
    await run<{ id: string }>(ch.createChannel, web.alice, {
      kind: "private",
      name: TAG,
      members: [web.bob.userId],
    })
  ).id
  const [row] = await db
    .insert(schema.galleryPhotos)
    .values({
      name: `${TAG} 合照`,
      uploaderId: web.alice.userId,
      mediaType: "image",
      original: "x",
      contentType: "image/jpeg",
      bytes: 1,
      width: 4,
      height: 3,
      takenAt: new Date(),
    })
    .returning({ id: schema.galleryPhotos.id })
  photo = row.id
  playlist = (
    await run<{ playlistId: string }>(lists.createPlaylist, web.alice, {
      title: SECRET,
    })
  ).playlistId
})

afterAll(async () => {
  if (!url) return
  const ids = Object.values(web).map((a) => a.userId)
  await db
    .delete(schema.chatChannels)
    .where(eq(schema.chatChannels.id, channel))
  await db
    .delete(schema.galleryPhotos)
    .where(eq(schema.galleryPhotos.id, photo))
  await db.delete(schema.user).where(inArray(schema.user.id, ids))
})

test.skipIf(!url)(
  "a portal link becomes a reference, others do not",
  async () => {
    const link = `https://portal.test/gallery/photos/${photo}`
    const body = `看${link}，還有 https://elsewhere.test/gallery/photos/${photo}`
    const message = await read(await send({ body }))
    expect(message.refs).toEqual([{ kind: "photo", id: photo }])
    expect(message.body).toBe(body)
    expect(cards.withoutCards(body, message.refs as never)).toBe(
      `看，還有 https://elsewhere.test/gallery/photos/${photo}`
    )
  }
)

test.skipIf(!url)(
  "only cards: no text needed, and previews name no title",
  async () => {
    const id = await send({ refs: [{ kind: "photo", id: photo }] })
    expect((await read(id)).body).toBe("")
    const [{ text }] = await db
      .select({ text: bodyOrFiles })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, id))
    expect(text).toBe("[照片]")
    const reply = await send({ body: "好看", thread_root_id: id })
    const { reply_to } = (await read(reply)) as unknown as {
      reply_to: { text: string }
    }
    expect(reply_to.text).toBe("[照片]")
  }
)

test.skipIf(!url)("nothing at all, and more than 4, are refused", async () => {
  const error = await send({ body: "" }).catch((e) => e)
  expect(error).toBeInstanceOf(Refusal)
  const many = Array.from({ length: 5 }, () => ({
    kind: "photo",
    id: randomUUID(),
  }))
  expect(await send({ refs: many }).catch((e) => e)).toBeInstanceOf(Error)
})

test.skipIf(!url)(
  "an edit takes its links again, deleting clears them",
  async () => {
    const id = await send({
      body: `https://portal.test/music`,
      refs: [{ kind: "photo", id: photo }],
    })
    expect((await read(id)).refs).toEqual([
      { kind: "photo", id: photo },
      { kind: "music", id: "now" },
    ])
    await run(ch.editChatMessage, web.alice, {
      message_id: id,
      body: "https://portal.test/wiki/infra/lab-ca",
    })
    expect((await read(id)).refs).toEqual([
      { kind: "photo", id: photo },
      { kind: "wiki", id: "infra/lab-ca" },
    ])
    await run(ch.deleteChatMessage, web.alice, { message_id: id })
    expect((await read(id)).refs).toEqual([])
  }
)

test.skipIf(!url)("each viewer's card is their own", async () => {
  const refs = [
    { kind: "playlist" as const, id: playlist },
    { kind: "photo" as const, id: photo },
    { kind: "photo" as const, id: "not-an-id" },
  ]
  const own = await cards.readCards(web.alice, refs)
  expect(own[`playlist:${playlist}`]).toMatchObject({
    state: "shown",
    title: SECRET,
    href: `/music/playlists/${playlist}`,
  })
  const other = await cards.readCards(web.bob, refs)
  expect(other[`playlist:${playlist}`]).toEqual({ state: "hidden" })
  expect(JSON.stringify(other)).not.toContain(SECRET)
  expect(other[`photo:${photo}`]).toMatchObject({ look: "photo", liked: false })
  expect(other["photo:not-an-id"]).toEqual({ state: "hidden" })
})

test.skipIf(!url)("a portal page that is no object stays a link", async () => {
  for (const path of [
    "/trip/stats",
    "/gallery/photos/not-an-id",
    "/wiki/new",
    "/wiki/files/a.png",
    "/wiki/infra/lab-ca?edit",
    "/wiki/infra/lab-ca#part",
    "/music?open=queue",
  ]) {
    const body = `https://portal.test${path}`
    expect((await read(await send({ body }))).refs).toEqual([])
  }
  const error = await send({ refs: [{ kind: "trip", id: "stats" }] }).catch(
    (e) => e
  )
  expect(error).toBeInstanceOf(Refusal)
})

test.skipIf(!url)(
  "a kind from a newer version never breaks the page",
  async () => {
    const id = await send({ body: "新的" })
    const refs = [{ kind: "comet", id: "1" }] as never
    await db
      .update(schema.chatMessages)
      .set({ refs })
      .where(eq(schema.chatMessages.id, id))
    expect((await read(id)).refs).toEqual(refs)
    expect(await cards.readCards(web.bob, refs)).toEqual({
      "comet:1": { state: "hidden" },
    })
  }
)
