import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { createHash, randomBytes } from "node:crypto"

// Calls in chat (issue 526) against a real, migrated Postgres named by
// INBOX_TEST_DATABASE_URL; skipped without one. LiveKit's room service is
// faked (no lab server is touched); tokens and webhook signatures use the
// real SDK with a test key.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.LIVEKIT_API_KEY = "APItest"
process.env.LIVEKIT_API_SECRET = randomBytes(24).toString("hex")

const TAG = `calltest${randomBytes(3).toString("hex")}`
const KEYS = ["alice", "bob", "carol", "dave"]

const opened: string[] = []
const closed: string[] = []
/** Who LiveKit says is in a room; a closed room is gone. */
const inRoom = new Map<string, string[]>()
/** Rooms being recorded, what each room was marked with, and who asked
 * Stanny in. */
const recorders = new Set<string>()
const marks: [string, string | null][] = []
const stanny = new Map<string, string>()
let busy = false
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
  const livekit = await import("@/lib/livekit")
  mock.module("@/lib/livekit", () => ({
    ...livekit,
    openCallRoom: async (name: string) => {
      opened.push(name)
    },
    closeCallRoom: async (name: string) => {
      closed.push(name)
    },
    callRoomOpen: async (name: string) => !closed.includes(name),
    callPeople: async (name: string) =>
      closed.includes(name) ? null : (inRoom.get(name) ?? []),
    enforceCameraLimit: async () => {},
    markRecording: async (name: string, title: string | null) => {
      marks.push([name, title])
    },
    recordedRooms: async () => new Set(recorders),
    stopRecording: async (name: string) => {
      recorders.delete(name)
    },
    inviteStanny: async (name: string, by: string) => {
      stanny.set(name, by)
    },
    dismissStanny: async (name: string) => {
      stanny.delete(name)
    },
  }))
  const meet = await import("@/lib/meet")
  mock.module("@/lib/meet", () => ({
    ...meet,
    meetConfigured: () => true,
    meetAction: async (name: string, { room }: { room: string }) => {
      if (name === "call_recordings")
        return {
          recordings: [
            {
              id: "EG_1",
              startedAt: "2026-12-16T01:00:00Z",
              endedAt: "2026-12-16T01:10:00Z",
              files: [{ name: `meet~${room}~t~~~~~#.mp4`, bytes: 9 }],
              summary: "說了什麼",
            },
          ],
        }
      if (busy) throw new meet.MeetRefused("錄影機都在用，等會議結束再錄")
      recorders.add(room)
      return { egress: `EG_${room}` }
    },
    meetRecordingFile: async (id: string, file: string) =>
      new Response(`${id} ${file}`),
  }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const { AccessToken, TokenVerifier } = await import("livekit-server-sdk")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const ch = await import("@/lib/actions/chat")
const ag = await import("@/lib/actions/agents")
const calls = await import("@/lib/actions/calls")
const extras = await import("@/lib/actions/call-extras")
const { reconcileCalls } = await import("@/lib/actions/call-cards")
const { POST } = await import("@/app/api/chat/calls/webhook/route")

type Actor = { userId: string; via: "web" | "mcp" | "api" }
type Call = {
  id: string
  channel_id: string
  state: string
  minutes: number | null
  in_call: { id: string }[]
  rings: boolean
  recording: boolean
  recorded: boolean
}
const web: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
const start = (actor: Actor, channel_id: string) =>
  run<{ call_id: string; existing: boolean }>(calls.startCall, actor, {
    channel_id,
  })
const token = (actor: Actor, call_id: string) =>
  run<{ token: string; url: string }>(calls.getCallToken, actor, { call_id })
const listed = async (actor: Actor, channel_id?: string) =>
  (
    await run<{ calls: Call[] }>(
      calls.listCalls,
      actor,
      channel_id ? { channel_id } : {}
    )
  ).calls
const roomOf = async (id: string) =>
  (
    await db
      .select({ room: schema.chatCalls.room })
      .from(schema.chatCalls)
      .where(eq(schema.chatCalls.id, id))
  )[0].room

/** A LiveKit webhook as LiveKit (and meet, passing it on) sends it. */
async function webhook(
  event: object,
  secret = process.env.LIVEKIT_API_SECRET!
) {
  const body = JSON.stringify(event)
  const signer = new AccessToken("APItest", secret)
  signer.sha256 = createHash("sha256").update(body).digest("base64")
  return POST(
    new Request("http://portal/api/chat/calls/webhook", {
      method: "POST",
      body,
      headers: {
        "content-type": "application/webhook+json",
        authorization: await signer.toJwt(),
      },
    })
  )
}
const joined = (room: string, actor: Actor) =>
  webhook({
    event: "participant_joined",
    id: randomBytes(4).toString("hex"),
    createdAt: Math.floor(Date.now() / 1000),
    room: { name: room },
    participant: { identity: `${actor.userId}.abcd1234`, name: "x" },
  })

let room: { id: string }
let dm: string

beforeAll(async () => {
  if (!url) return
  for (const key of KEYS) {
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
  room = await run<{ id: string }>(ch.createChannel, web.alice, {
    kind: "private",
    name: `${TAG} room`,
    members: [`${TAG}-bob`, `${TAG}-carol`],
  })
  dm = (
    await run<{ channel_id: string }>(ch.openDm, web.alice, {
      with: `${TAG}-bob`,
    })
  ).channel_id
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
  "a channel's members get a token for its call; nobody else does",
  async () => {
    const { call_id, existing } = await start(web.alice, room.id)
    expect(existing).toBe(false)
    const name = await roomOf(call_id)
    expect(opened).toContain(name)

    // Starting again joins the same call.
    expect((await start(web.bob, room.id)).call_id).toBe(call_id)

    const { token: jwt } = await token(web.bob, call_id)
    const claims = await new TokenVerifier(
      "APItest",
      process.env.LIVEKIT_API_SECRET!
    ).verify(jwt)
    expect(claims.video?.room).toBe(name)
    expect(claims.sub).toStartWith(`${web.bob.userId}.`)

    // dave is not in the channel: the same answer as no such call.
    const outsider = token(web.dave, call_id)
    expect(outsider).rejects.toBeInstanceOf(Refusal)
    expect(outsider).rejects.toThrow("找不到這通通話")
    expect(start(web.dave, room.id)).rejects.toBeInstanceOf(Refusal)
    expect(await listed(web.dave)).toEqual([])

    // An agent never joins.
    expect(
      run(
        calls.getCallToken,
        { ...web.bob, via: "api", agent: "account" } as never,
        {
          call_id,
        }
      )
    ).rejects.toBeInstanceOf(Refusal)

    // Only who started a channel call ends it for everyone.
    expect(run(calls.endCall, web.bob, { call_id })).rejects.toBeInstanceOf(
      Refusal
    )
    await run(calls.endCall, web.alice, { call_id })
    expect(closed).toContain(name)
    expect(token(web.bob, call_id)).rejects.toThrow("通話已結束")
  }
)

test.skipIf(!url)(
  "a direct-message call rings the other person, and declining shows on the card",
  async () => {
    const { call_id } = await start(web.alice, dm)
    const [forBob] = await listed(web.bob)
    expect(forBob).toMatchObject({ id: call_id, state: "ringing", rings: true })
    const [forAlice] = await listed(web.alice)
    expect(forAlice.rings).toBe(false)

    await run(calls.endCall, web.bob, { call_id })
    const [card] = await listed(web.alice, dm)
    expect(card).toMatchObject({ id: call_id, state: "declined" })
    expect(await listed(web.bob)).toEqual([])
  }
)

test.skipIf(!url)(
  "signed webhooks move the card; unsigned ones are refused",
  async () => {
    const { call_id } = await start(web.alice, dm)
    const name = await roomOf(call_id)

    // A wrong signature or none changes nothing.
    const forged = await webhook(
      {
        event: "participant_joined",
        room: { name },
        participant: { identity: `${web.bob.userId}.ffff0000` },
      },
      "not-the-secret"
    )
    expect(forged.status).toBe(401)
    const bare = await POST(
      new Request("http://portal/x", { method: "POST", body: "{}" })
    )
    expect(bare.status).toBe(401)
    expect((await listed(web.alice, dm))[0].state).toBe("ringing")

    expect((await joined(name, web.alice)).status).toBe(204)
    expect((await joined(name, web.bob)).status).toBe(204)
    const [active] = await listed(web.alice, dm)
    expect(active.state).toBe("active")
    expect(active.in_call.map((p) => p.id).sort()).toEqual(
      [web.alice.userId, web.bob.userId].sort()
    )

    const finished = await webhook({
      event: "room_finished",
      id: randomBytes(4).toString("hex"),
      createdAt: Math.floor(Date.now() / 1000),
      room: { name },
    })
    expect(finished.status).toBe(204)
    const [ended] = await listed(web.alice, dm)
    expect(ended).toMatchObject({ state: "ended", minutes: 1, in_call: [] })
  }
)

const left = (room: string, actor: Actor) =>
  webhook({
    event: "participant_left",
    id: randomBytes(4).toString("hex"),
    createdAt: Math.floor(Date.now() / 1000),
    room: { name: room },
    participant: { identity: `${actor.userId}.abcd1234`, name: "x" },
  })

test.skipIf(!url)(
  "hanging up before an answer stops the ringing; calling again rings anew",
  async () => {
    const first = await start(web.alice, dm)
    const name = await roomOf(first.call_id)
    await joined(name, web.alice)
    expect((await listed(web.bob))[0].rings).toBe(true)
    await left(name, web.alice)
    expect(await listed(web.bob)).toEqual([])
    expect((await listed(web.alice, dm))[0].state).toBe("cancelled")
    expect(closed).toContain(name)

    // Answered, then both left: the room lives a minute more, but a new
    // call is a new ring.
    const second = await start(web.alice, dm)
    const room2 = await roomOf(second.call_id)
    for (const who of [web.alice, web.bob]) await joined(room2, who)
    for (const who of [web.alice, web.bob]) await left(room2, who)
    const third = await start(web.alice, dm)
    expect(third.existing).toBe(false)
    expect((await listed(web.bob))[0]).toMatchObject({
      id: third.call_id,
      rings: true,
    })
    await run(calls.endCall, web.alice, { call_id: third.call_id })
  }
)

test.skipIf(!url)("a channel call waits for people to come back", async () => {
  const { call_id } = await start(web.alice, room.id)
  const name = await roomOf(call_id)
  await joined(name, web.alice)
  await left(name, web.alice)
  expect(await start(web.bob, room.id)).toMatchObject({
    call_id,
    existing: true,
  })
  await run(calls.endCall, web.alice, { call_id })
})

test.skipIf(!url)(
  "a direct message with only an agent has no call",
  async () => {
    await run(ag.createAgent, web.bob, { handle: `${TAG}bot`, name: "Bot" })
    const { channel_id } = await run<{ channel_id: string }>(
      ch.openDm,
      web.carol,
      { with: `@${TAG}bot` }
    )
    expect(start(web.carol, channel_id)).rejects.toThrow("agent 不能通話")
  }
)

// Portal restarts on every deploy: the next three lose every webhook.
const age = (id: string, seconds: number) =>
  db
    .update(schema.chatCalls)
    .set({ startedAt: new Date(Date.now() - seconds * 1000) })
    .where(eq(schema.chatCalls.id, id))

/** One card in the dm: backdating a call changes the list's order. */
const cardOf = async (id: string) =>
  (await listed(web.alice, dm)).find((c) => c.id === id)!

test.skipIf(!url)(
  "answering stops the ringing without any webhook, and hanging up is not a decline",
  async () => {
    const { call_id } = await start(web.alice, dm)
    const name = await roomOf(call_id)
    await token(web.alice, call_id)
    expect((await listed(web.bob))[0].rings).toBe(true)
    await token(web.bob, call_id)
    expect((await listed(web.bob))[0]).toMatchObject({
      state: "active",
      rings: false,
    })
    // Pressing the call button while in it goes back to it.
    inRoom.set(name, [`${web.alice.userId}.a`, `${web.bob.userId}.b`])
    expect((await start(web.bob, dm)).call_id).toBe(call_id)
    await run(calls.endCall, web.bob, { call_id })
    expect((await listed(web.alice, dm))[0].state).toBe("ended")
  }
)

test.skipIf(!url)(
  "reconciling learns who is in a call, and that it is over",
  async () => {
    const { call_id } = await start(web.alice, dm)
    const name = await roomOf(call_id)
    inRoom.set(name, [`${web.alice.userId}.a`, `${web.bob.userId}.b`])
    await reconcileCalls()
    const on = await cardOf(call_id)
    expect(on).toMatchObject({ state: "active" })
    expect(on.in_call.length).toBe(2)
    // The room closed by itself after a minute empty, 3 minutes in.
    await age(call_id, 180)
    closed.push(name)
    await reconcileCalls()
    expect(await cardOf(call_id)).toMatchObject({
      state: "ended",
      minutes: 2,
      in_call: [],
    })
  }
)

test.skipIf(!url)(
  "reconciling ends a call nobody answered: missed when it rang out, cancelled when the caller hung up",
  async () => {
    const first = await start(web.alice, dm)
    const name = await roomOf(first.call_id)
    await token(web.alice, first.call_id)
    inRoom.set(name, [`${web.alice.userId}.a`])
    await age(first.call_id, 30)
    await reconcileCalls()
    expect((await cardOf(first.call_id)).state).toBe("ringing")
    await age(first.call_id, 51)
    await reconcileCalls()
    expect((await cardOf(first.call_id)).state).toBe("missed")
    expect(closed).toContain(name)

    const second = await start(web.alice, dm)
    await token(web.alice, second.call_id)
    inRoom.set(await roomOf(second.call_id), [])
    await age(second.call_id, 5)
    await reconcileCalls()
    expect((await cardOf(second.call_id)).state).toBe("ringing")
    await age(second.call_id, 20)
    await reconcileCalls()
    expect((await cardOf(second.call_id)).state).toBe("cancelled")
  }
)

// Recording and Stanny (issue 623).
async function callWith(...people: Actor[]) {
  const { call_id } = await start(web.alice, room.id)
  const name = await roomOf(call_id)
  inRoom.set(
    name,
    people.map((p) => `${p.userId}.abcd1234`)
  )
  for (const p of people) await joined(name, p)
  return { call_id, name }
}
const record = (actor: Actor, call_id: string) =>
  run(extras.startCallRecording, actor, { call_id })
const inChannel = async (id: string) =>
  (await listed(web.bob, room.id)).find((c) => c.id === id)!

test.skipIf(!url)(
  "only the starter, in the call, records it; the channel alone sees the result",
  async () => {
    const { call_id, name } = await callWith(web.bob)
    expect(record(web.alice, call_id)).rejects.toThrow("你不在這通通話裡")
    inRoom.set(name, [`${web.alice.userId}.a`, `${web.bob.userId}.a`])
    expect(record(web.bob, call_id)).rejects.toThrow("只有發起通話的人")
    expect(record(web.dave, call_id)).rejects.toThrow("找不到這通通話")
    expect((await inChannel(call_id)).recording).toBe(false)

    await record(web.alice, call_id)
    expect(marks.at(-1)).toEqual([name, `# ${TAG} room`])
    expect(await inChannel(call_id)).toMatchObject({
      recording: true,
      recorded: true,
    })

    // Anyone in the call stops it; someone in the channel but not in the
    // call does not.
    const stop = (who: Actor) => run(extras.stopCallRecording, who, { call_id })
    expect(stop(web.carol)).rejects.toThrow("你不在這通通話裡")
    await stop(web.bob)
    expect(marks.at(-1)).toEqual([name, null])
    expect(recorders.has(name)).toBe(false)
    expect((await inChannel(call_id)).recording).toBe(false)
    await run(calls.endCall, web.alice, { call_id })

    const found = await run<{
      recordings: { video: string; transcript: null; summary: string }[]
    }>(extras.getCallRecordings, web.carol, { call_id })
    expect(found.recordings[0]).toMatchObject({
      transcript: null,
      summary: "說了什麼",
    })
    expect(found.recordings[0].video).toStartWith(
      `/api/chat/calls/${call_id}/recordings/EG_1/`
    )
    const file = (who: Actor, file: string) =>
      run<Response>(extras.callRecordingFile, who, {
        call_id,
        recording_id: "EG_1",
        file,
      })
    const mine = `meet~${name}~t~~~~~#.mp4`
    expect((await file(web.carol, mine)).ok).toBe(true)
    expect(file(web.dave, mine)).rejects.toBeInstanceOf(Refusal)
    expect(
      run(extras.getCallRecordings, web.dave, { call_id })
    ).rejects.toBeInstanceOf(Refusal)
    // A recording of another call, through a call of one's own.
    expect(file(web.carol, "meet~call_other~t~~~~~x.mp4")).rejects.toThrow(
      "找不到這個檔案"
    )
  }
)

test.skipIf(!url)(
  "a refused recording leaves no mark, and one that ends by itself is cleared",
  async () => {
    const { call_id, name } = await callWith(web.alice, web.bob)
    busy = true
    expect(await record(web.alice, call_id).catch(String)).toContain(
      "錄影機都在用"
    )
    busy = false
    expect(marks.at(-1)).toEqual([name, null])
    expect(await inChannel(call_id)).toMatchObject({
      recording: false,
      recorded: false,
    })

    const egressEnded = (egressId: string) =>
      webhook({
        event: "egress_ended",
        id: randomBytes(4).toString("hex"),
        createdAt: Math.floor(Date.now() / 1000),
        egressInfo: { egressId, roomName: name },
      })
    await record(web.alice, call_id)
    // The end of an earlier recording does not touch this one.
    await egressEnded("EG_before")
    expect((await inChannel(call_id)).recording).toBe(true)
    await egressEnded(`EG_${name}`)
    expect((await inChannel(call_id)).recording).toBe(false)

    // That webhook lost: reconciling sees nothing records the room.
    await record(web.alice, call_id)
    recorders.clear()
    await reconcileCalls()
    expect((await inChannel(call_id)).recording).toBe(true)
    await db
      .update(schema.chatCalls)
      .set({ recordingSince: new Date(Date.now() - 40_000) })
      .where(eq(schema.chatCalls.id, call_id))
    await reconcileCalls()
    expect((await inChannel(call_id)).recording).toBe(false)

    // One nobody was told about is stopped.
    recorders.add(name)
    await reconcileCalls()
    expect(recorders.has(name)).toBe(false)

    // The last one out ends it.
    await record(web.alice, call_id)
    for (const who of [web.alice, web.bob]) await left(name, who)
    expect(recorders.has(name)).toBe(false)
    expect((await inChannel(call_id)).recording).toBe(false)
    await run(calls.endCall, web.alice, { call_id })
  }
)

test.skipIf(!url)("Stanny comes when someone in the call asks", async () => {
  const { call_id, name } = await callWith(web.bob)
  expect(
    run(extras.inviteStannyToCall, web.carol, { call_id })
  ).rejects.toThrow("你不在這通通話裡")
  await run(extras.inviteStannyToCall, web.bob, { call_id })
  expect(stanny.get(name)).toBe(`${TAG}-bob`)
  await run(extras.dismissStannyFromCall, web.bob, { call_id })
  expect(stanny.has(name)).toBe(false)
  await run(calls.endCall, web.alice, { call_id })
})
