import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"

import sharp from "sharp"

// Chat attachments (issue 519) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. Nextcloud is an in-memory
// folder, so the tests also see when bytes are deleted.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `attest${randomBytes(3).toString("hex")}`
const CACHE = `/tmp/${TAG}-cache`
process.env.CHAT_CACHE_DIR = CACHE
const u = (key: string) => `${TAG}-${key}`
const KEYS = ["alice", "bob", "carol"]

/** id -> file name -> bytes */
const stored = new Map<string, Map<string, Uint8Array>>()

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
  const nextcloud = await import("@/lib/gallery/nextcloud")
  mock.module("@/lib/gallery/nextcloud", () => ({
    ...nextcloud,
    chatFiles: {
      put: async (id: string, files: { name: string; body: Uint8Array }[]) => {
        stored.set(id, new Map(files.map((f) => [f.name, f.body])))
      },
      get: async (id: string, file: string) => {
        const body = stored.get(id)?.get(file)
        return body ? new Response(body as BodyInit) : null
      },
      exists: async (id: string) => stored.has(id),
      remove: async (id: string) => {
        stored.delete(id)
      },
    },
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const at = await import("@/lib/actions/chat-attachments")
const ag = await import("@/lib/actions/agents")

type Actor = {
  userId: string
  via: "web" | "mcp" | "api"
  client?: string
  agent?: "account"
  agentId?: string
}
const web: Record<string, Actor> = {}
let bot: Actor
let botHandle: string
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
}

type Uploaded = { attachment_id: string; kind: string; size: number }
type Got = { base64: string; content_type: string; name: string }

let png: string
const upload = (actor: Actor, channel_id: string, name = "shot.png") =>
  run<Uploaded>(at.uploadChatAttachment, actor, {
    channel_id,
    name,
    base64: png,
  })
const get = (actor: Actor, attachment_id: string) =>
  run<Got>(at.getChatAttachment, actor, { attachment_id })
const channel = (kind: "public" | "private", members: string[]) =>
  run<{ id: string }>(ch.createChannel, web.alice, {
    kind,
    name: `${TAG} ${kind} ${randomBytes(2).toString("hex")}`,
    members,
  })

beforeAll(async () => {
  if (!url) return
  png = (
    await sharp({
      create: {
        width: 40,
        height: 30,
        channels: 3,
        background: { r: 51, g: 102, b: 204 },
      },
    })
      .png()
      .toBuffer()
  ).toString("base64")
  for (const key of KEYS) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG}${key}`,
        username: u(key),
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    web[key] = { userId: row.id, via: "web" }
  }
  botHandle = `${TAG}bot`
  const agent = await run<{ id: string }>(ag.createAgent, web.alice, {
    handle: botHandle,
    name: "Bot",
  })
  bot = {
    userId: web.alice.userId,
    via: "api",
    agent: "account",
    agentId: agent.id,
    client: "test-agent",
  }
})

afterAll(async () => {
  if (!url) return
  await db.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(web).map((p) => p.userId)
    )
  )
})

test.skipIf(!url)(
  "only the uploader sees an unsent file; once sent, the channel does",
  async () => {
    const c = await channel("private", [u("bob")])
    const up = await upload(web.alice, c.id)
    expect(up.kind).toBe("image")
    expect((await get(web.alice, up.attachment_id)).content_type).toBe(
      "image/webp"
    )
    await refused(get(web.bob, up.attachment_id))

    await run(ch.sendChatMessage, web.alice, {
      channel_id: c.id,
      attachment_ids: [up.attachment_id],
    })
    expect((await get(web.bob, up.attachment_id)).name).toBe("shot.png")
    const { messages } = await run<{
      messages: { id: string; body: string; attachments: { id: string }[] }[]
    }>(ch.listMessages, web.bob, { channel_id: c.id })
    expect(messages.at(-1)).toMatchObject({
      body: "",
      attachments: [{ id: up.attachment_id }],
    })
    // Mail, notices and inbox previews read the file names instead.
    const { bodyOrFiles } = await import("@/lib/actions/chat-body")
    const [shown] = await db
      .select({ text: bodyOrFiles })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, messages.at(-1)!.id))
    expect(shown.text).toBe("[shot.png]")
  }
)

test.skipIf(!url)(
  "a member outside a private channel and an agent not in it are refused",
  async () => {
    const c = await channel("private", [u("bob")])
    const up = await upload(web.alice, c.id)
    await run(ch.sendChatMessage, web.alice, {
      channel_id: c.id,
      body: "look",
      attachment_ids: [up.attachment_id],
    })
    await refused(get(web.carol, up.attachment_id))
    await refused(
      run(at.openChatAttachment, web.carol, {
        attachment_id: up.attachment_id,
        variant: "full",
      })
    )
    await refused(get(bot, up.attachment_id))

    await run(ch.addChannelMembers, web.alice, {
      channel_id: c.id,
      members: [`@${botHandle}`],
    })
    const got = await get(bot, up.attachment_id)
    expect(Buffer.from(got.base64, "base64").length).toBeGreaterThan(0)

    // Bob leaves: he no longer gets it.
    await run(ch.leaveChannel, web.bob, { channel_id: c.id })
    await refused(get(web.bob, up.attachment_id))
  }
)

test.skipIf(!url)("an agent in the channel sends a file", async () => {
  const c = await channel("private", [u("bob"), `@${botHandle}`])
  const up = await upload(bot, c.id, "from-bot.png")
  await run(ch.sendChatMessage, bot, {
    channel_id: c.id,
    body: "here",
    attachment_ids: [up.attachment_id],
  })
  expect((await get(web.bob, up.attachment_id)).name).toBe("from-bot.png")
})

test.skipIf(!url)(
  "a browser that has the bytes is answered without storage, if it may read",
  async () => {
    const { id } = await channel("private", [u("bob")])
    const file = await upload(web.alice, id)
    await run(ch.sendChatMessage, web.alice, {
      channel_id: id,
      attachment_ids: [file.attachment_id],
      client_ref: randomBytes(4).toString("hex"),
    })
    const ask = (actor: Actor) =>
      run<{ body: unknown }>(at.openChatAttachment, actor, {
        attachment_id: file.attachment_id,
        variant: "thumb",
        known: true,
      })
    stored.delete(file.attachment_id)
    expect((await ask(web.bob)).body).toBeNull()
    await refused(ask(web.carol))
  }
)

test.skipIf(!url)(
  "an image is read from storage once, still checked every time, and goes with its file",
  async () => {
    const { id } = await channel("private", [u("bob")])
    const file = await upload(web.alice, id)
    await run(ch.sendChatMessage, web.alice, {
      channel_id: id,
      attachment_ids: [file.attachment_id],
      client_ref: randomBytes(4).toString("hex"),
    })
    const open = (actor: Actor) =>
      run<{ body: Uint8Array }>(at.openChatAttachment, actor, {
        attachment_id: file.attachment_id,
        variant: "thumb",
      })
    const first = await open(web.bob)
    // Storage loses it: the copy still answers, for a member only.
    const kept = stored.get(file.attachment_id)!
    stored.delete(file.attachment_id)
    expect(Buffer.from((await open(web.bob)).body)).toEqual(
      Buffer.from(first.body)
    )
    await refused(open(web.carol))
    // Removed: the copy goes too.
    const copy = `${CACHE}/${file.attachment_id}-thumb.webp`
    expect(existsSync(copy)).toBe(true)
    stored.set(file.attachment_id, kept)
    await run(at.removeChatAttachment, web.alice, {
      attachment_id: file.attachment_id,
    })
    expect(existsSync(copy)).toBe(false)
  }
)

test.skipIf(!url)(
  "nobody sends another's upload, or one from another channel",
  async () => {
    const c = await channel("private", [u("bob")])
    const other = await channel("private", [u("bob")])
    const up = await upload(web.alice, c.id)
    await refused(
      run(ch.sendChatMessage, web.bob, {
        channel_id: c.id,
        attachment_ids: [up.attachment_id],
      })
    )
    await refused(
      run(ch.sendChatMessage, web.alice, {
        channel_id: other.id,
        attachment_ids: [up.attachment_id],
      })
    )
    await refused(upload(web.carol, c.id))
    await refused(
      run(ch.sendChatMessage, web.alice, { channel_id: c.id, body: "" })
    )
  }
)

test.skipIf(!url)(
  "removing a file or deleting its message deletes the bytes",
  async () => {
    const c = await channel("private", [u("bob")])
    const one = await upload(web.alice, c.id)
    const two = await upload(web.alice, c.id)
    const sent = await run<{ message_id: string }>(
      ch.sendChatMessage,
      web.alice,
      {
        channel_id: c.id,
        attachment_ids: [one.attachment_id, two.attachment_id],
      }
    )
    expect(stored.has(one.attachment_id)).toBe(true)

    await refused(
      run(at.removeChatAttachment, web.bob, {
        attachment_id: one.attachment_id,
      })
    )
    await run(at.removeChatAttachment, web.alice, {
      attachment_id: one.attachment_id,
    })
    expect(stored.has(one.attachment_id)).toBe(false)
    await refused(get(web.bob, one.attachment_id))

    await run(ch.deleteChatMessage, web.alice, { message_id: sent.message_id })
    expect(stored.has(two.attachment_id)).toBe(false)
    const rows = await db
      .select()
      .from(schema.chatAttachments)
      .where(eq(schema.chatAttachments.channelId, c.id))
    expect(rows).toHaveLength(0)
  }
)

test.skipIf(!url)(
  "the last file removed from a message with no text deletes it",
  async () => {
    const c = await channel("private", [u("bob")])
    const up = await upload(web.alice, c.id)
    const sent = await run<{ message_id: string }>(
      ch.sendChatMessage,
      web.alice,
      { channel_id: c.id, attachment_ids: [up.attachment_id] }
    )
    await run(at.removeChatAttachment, web.alice, {
      attachment_id: up.attachment_id,
    })
    const [row] = await db
      .select({ deletedAt: schema.chatMessages.deletedAt })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, sent.message_id))
    expect(row.deletedAt).not.toBeNull()
  }
)

test.skipIf(!url)("Windows programs are refused", async () => {
  const c = await channel("private", [u("bob")])
  await refused(upload(web.alice, c.id, "setup.exe"))
  await refused(upload(web.alice, c.id, "run.PS1"))
})
