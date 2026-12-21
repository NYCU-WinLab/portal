import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { exportJWK, generateKeyPair, SignJWT } from "jose"

// The cloud scope (issue 721): another lab service (viewer, meet, video)
// acts in the lab cloud for the member who consented, with a Keycloak token
// of its /developers application, on /api/actions. The token is checked for
// real against a local key set standing in for Keycloak; the file service
// runs on a temporary folder. Against a migrated Postgres named by
// FILES_TEST_DATABASE_URL; skipped without one.
const url = process.env.FILES_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= "cloud-scope-test-secret"
process.env.BETTER_AUTH_URL = "https://portal.test"

const TAG = `scope${randomBytes(3).toString("hex")}`
const sub = (key: string) => `${TAG}-sub-${key}`
/** Members who have left the lab; tests change it. */
const left = new Set<string>()

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    enabledAccountIds: async () => new Set([sub("a"), sub("b")]),
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () =>
      ["proj", "other"].map((key) => ({
        id: `${TAG}-${key}-id`,
        name: `${TAG}-${key}`,
        label: key,
        gitlabPath: null,
      })),
    getKeycloakUserGroupPaths: async () => [],
  }))
  const member = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...member,
    isLabMember: async (id: string) => !left.has(id),
    isLabMemberNow: async (id: string) => !left.has(id),
  }))
  mock.module("@/lib/auth/session", () => ({ getSession: async () => null }))
}

const { db } = await import("@/lib/db")
const { eq, inArray } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const f = await import("@/lib/actions/files")
const { parseKeys } = await import("@/files/ticket")
const { createFileService } = await import("@/files/server")
const { DirectoryStorage } = await import("@/files/storage")
const { CLOUD_SCOPE_ACTIONS } = await import("@/lib/developers/policy")
const actionRoute = await import("@/app/api/actions/[name]/route")
const listRoute = await import("@/app/api/actions/route")
const eventsRoute = await import("@/app/api/events/route")

const audience = "https://portal.test/api/developers"
const keys = await generateKeyPair("RS256")
const strangerKeys = await generateKeyPair("RS256")
let issuer = ""
const ids: Record<string, string> = {}
const apps: Record<string, string> = {}
let root = ""
let close = () => {}

type Claims = Record<string, unknown>
/** A Keycloak access token as the realm would issue it, with overrides. */
async function token(
  claims: Claims = {},
  { key = keys.privateKey, kid = "k1" } = {}
) {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({
    typ: "Bearer",
    azp: apps.cloud,
    sub: sub("a"),
    scope: "openid portal-cloud",
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(issuer)
    .setAudience((claims.aud as string) ?? audience)
    .setIssuedAt((claims.iat as number) ?? now)
    .setExpirationTime(now + 300)
    .sign(key)
}

const post = async (name: string, bearer: string, input: unknown = {}) => {
  const response = await actionRoute.POST(
    new Request(`https://portal.test/api/actions/${name}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    }),
    { params: Promise.resolve({ name }) }
  )
  return { status: response.status, body: await response.json() }
}

beforeAll(async () => {
  if (!url) return
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256" }
  const realm = Bun.serve({
    port: 0,
    fetch: (r) =>
      new URL(r.url).pathname.endsWith("/protocol/openid-connect/certs")
        ? Response.json({ keys: [jwk] })
        : new Response(null, { status: 404 }),
  })
  issuer = `http://127.0.0.1:${realm.port}/realms/winlab`
  process.env.KEYCLOAK_ISSUER = issuer

  root = await mkdtemp(join(tmpdir(), "cloud-scope-test-"))
  const fileKey = `t:${randomBytes(32).toString("base64")}`
  process.env.FILES_KEYS = fileKey
  const storage = new DirectoryStorage(root)
  await storage.init()
  const { server, start, stop } = createFileService({
    storage,
    keys: parseKeys(fileKey),
    url: "http://files.test",
    portalOrigin: "https://portal.test",
    receiptsUrl: "http://127.0.0.1:9/api/cloud/receipts",
    receiptEvery: 200,
    hopFile: null,
    log: () => {},
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  process.env.FILES_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  start()
  close = () => {
    stop()
    server.close()
    realm.stop(true)
  }

  for (const key of ["a", "b"]) {
    const [row] = await db
      .insert(schema.user)
      .values({
        name: `${TAG} ${key}`,
        username: `${TAG}-${key}`,
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      })
      .returning({ id: schema.user.id })
    await db.insert(schema.account).values({
      userId: row.id,
      providerId: "keycloak",
      accountId: sub(key),
      updatedAt: new Date(),
    })
    ids[key] = row.id
  }
  const app = (approvedScopes: string[], more: object = {}) =>
    db
      .insert(schema.developerApps)
      .values({
        ownerId: ids.b,
        name: `${TAG} app`,
        description: "test",
        contactEmail: `app@${TAG}.test`,
        privacyUrl: "https://example.test/privacy",
        clientType: "public",
        redirectUris: ["https://example.test/callback"],
        approvedScopes,
        keycloakRat: "sealed",
        ...more,
      })
      .returning({ id: schema.developerApps.id })
      .then(([row]) => row.id)
  apps.cloud = await app(["profile", "cloud"])
  apps.plain = await app(["profile", "name", "groups"])
  apps.off = await app(["profile", "cloud"], { enabled: false })
  apps.revoked = await app(["profile", "cloud"], {
    keycloakNotBefore: Math.floor(Date.now() / 1000) + 60,
  })
  apps.legacy = await app(["profile", "cloud"], { keycloakRat: null })
})

afterAll(async () => {
  if (!url) return
  close()
  const members = Object.values(ids)
  await db
    .delete(schema.mailOutbox)
    .where(eq(schema.mailOutbox.kind, "cloud_recording"))
  await db.delete(schema.chatChannels).where(
    inArray(
      schema.chatChannels.dmKey,
      members.map((id) => `u:${id}`)
    )
  )
  for (const key of ["proj", "other"])
    await db
      .delete(schema.chatChannels)
      .where(eq(schema.chatChannels.groupSlug, `${TAG}-${key}`))
  const spaces = db
    .select({ id: schema.cloudSpaces.id })
    .from(schema.cloudSpaces)
    .where(inArray(schema.cloudSpaces.userId, members))
  await db
    .delete(schema.cloudUploads)
    .where(inArray(schema.cloudUploads.spaceId, spaces))
  await db
    .delete(schema.cloudNodes)
    .where(inArray(schema.cloudNodes.spaceId, spaces))
  await db
    .delete(schema.cloudSpaces)
    .where(inArray(schema.cloudSpaces.userId, members))
  await db
    .delete(schema.cloudAccessEvents)
    .where(inArray(schema.cloudAccessEvents.userId, members))
  await db
    .delete(schema.developerApps)
    .where(inArray(schema.developerApps.ownerId, members))
  await db.delete(schema.user).where(inArray(schema.user.id, members))
  await rm(root, { recursive: true, force: true })
})

const upload = (userId: string, name: string, text: string) =>
  runAction(
    f.uploadFile,
    { userId, via: "web" },
    {
      name,
      folder_id: null,
      base64: Buffer.from(text).toString("base64"),
    }
  ) as Promise<{ id: string; name: string }>

test.skipIf(!url)(
  "a cloud token runs the cloud actions as the member who consented",
  async () => {
    const bearer = await token()
    const put = await post("upload_file", bearer, {
      name: "from-viewer.txt",
      folder_id: null,
      base64: Buffer.from("hello").toString("base64"),
    })
    expect(put.status).toBe(200)
    const listed = await post("list_files", bearer, { folder_id: null })
    expect(listed.status).toBe(200)
    expect(listed.body.entries.map((e: { name: string }) => e.name)).toContain(
      "from-viewer.txt"
    )
    // It landed in member a's own space, not the application owner's (b).
    const [node] = await db
      .select({ spaceId: schema.cloudNodes.spaceId })
      .from(schema.cloudNodes)
      .where(eq(schema.cloudNodes.id, put.body.id))
    const [space] = await db
      .select({ userId: schema.cloudSpaces.userId })
      .from(schema.cloudSpaces)
      .where(eq(schema.cloudSpaces.id, node.spaceId))
    expect(space.userId).toBe(ids.a)
    const download = await post("get_file_download", bearer, {
      id: put.body.id,
    })
    expect(download.status).toBe(200)
    expect(await (await fetch(download.body.url)).text()).toBe("hello")

    const offered = await listRoute.GET(
      new Request("https://portal.test/api/actions", {
        headers: { authorization: `Bearer ${bearer}` },
      })
    )
    const names = (
      (await offered.json()) as { actions: { name: string }[] }
    ).actions.map((a) => a.name)
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) expect(CLOUD_SCOPE_ACTIONS.has(name)).toBe(true)
  }
)

test.skipIf(!url)(
  "a cloud token cannot reach another member's files",
  async () => {
    const theirs = await upload(ids.b, "private.txt", "b only")
    const bearer = await token()
    for (const name of ["get_file_download", "get_file", "get_file_info"]) {
      const answer = await post(name, bearer, { id: theirs.id })
      expect(answer.status).toBe(400)
      expect(answer.body.error).toContain("找不到")
    }
    const into = await post("list_files", bearer, { folder_id: theirs.id })
    expect(into.status).toBe(400)
    const found = await post("find_files", bearer, { query: "private" })
    expect(JSON.stringify(found.body)).not.toContain(theirs.id)
  }
)

test.skipIf(!url)("a cloud token runs nothing outside its list", async () => {
  const bearer = await token()
  const mine = await upload(ids.a, "keep.txt", "keep")
  for (const [name, input] of [
    ["delete_file", { id: mine.id }],
    ["purge_file", { id: mine.id }],
    ["rename_file", { id: mine.id, name: "x.txt" }],
    ["move_file", { id: mine.id, folder_id: null }],
    ["share_file", { id: mine.id, member: ids.b, role: "viewer" }],
    ["create_file_link", { id: mine.id }],
    ["export_my_files", {}],
    ["whoami", {}],
    ["send_chat_message", { channel_id: crypto.randomUUID(), text: "hi" }],
    ["open_door", {}],
    [
      "review_developer_scopes",
      { id: crypto.randomUUID(), approve: true, note: "ok" },
    ],
  ] as const) {
    const answer = await post(name, bearer, input)
    expect([403, 404]).toContain(answer.status)
  }
  expect((await post("get_file", bearer, { id: mine.id })).status).toBe(200)

  // Other routes that take a key refuse it outright.
  const events = await eventsRoute.GET(
    new Request("https://portal.test/api/events", {
      headers: { authorization: `Bearer ${bearer}` },
    })
  )
  expect(events.status).toBe(403)
})

test.skipIf(!url)(
  "only a genuine, approved, current token gets in",
  async () => {
    const now = Math.floor(Date.now() / 1000)
    const cases: [string, string, number][] = [
      ["no cloud scope", await token({ scope: "openid portal-name" }), 403],
      ["app not approved", await token({ azp: apps.plain }), 403],
      ["app disabled", await token({ azp: apps.off }), 401],
      ["app on portal's old OAuth", await token({ azp: apps.legacy }), 401],
      ["revoked", await token({ azp: apps.revoked, iat: now }), 401],
      ["unknown app", await token({ azp: crypto.randomUUID() }), 401],
      ["not a uuid", await token({ azp: "portal-mcp" }), 401],
      ["an ID token", await token({ typ: "ID" }), 401],
      ["unknown member", await token({ sub: `${TAG}-nobody` }), 403],
      [
        "another key",
        await token({}, { key: strangerKeys.privateKey, kid: "k1" }),
        401,
      ],
      [
        "the app's audience",
        await token({ aud: "https://portal.winlab.tw/api" }),
        401,
      ],
    ]
    for (const [why, bearer, status] of cases) {
      const answer = await post("list_files", bearer, { folder_id: null })
      expect({ why, status: answer.status }).toEqual({ why, status })
    }
    left.add(ids.a)
    try {
      const gone = await post("list_files", await token(), { folder_id: null })
      expect(gone.status).toBe(403)
    } finally {
      left.delete(ids.a)
    }
  }
)

test.skipIf(!url)(
  "a cloud token sees its room and tells the member's own project",
  async () => {
    const bearer = await token()
    const usage = await post("get_my_cloud_usage", bearer)
    expect(usage.status).toBe(200)
    expect(usage.body.available).toBeGreaterThan(0)
    expect(usage.body.available).toBeLessThanOrEqual(usage.body.limit)

    // a is in the project's channel; nobody is in the other one.
    const channel = async (key: string, members: string[]) => {
      const [row] = await db
        .insert(schema.chatChannels)
        .values({ kind: "private", name: key, groupSlug: `${TAG}-${key}` })
        .returning({ id: schema.chatChannels.id })
      for (const userId of members)
        await db
          .insert(schema.chatMembers)
          .values({ channelId: row.id, userId })
      return row.id
    }
    const project = await channel("proj", [ids.a])
    await channel("other", [])
    const messagesIn = (id: string) =>
      db
        .select()
        .from(schema.chatMessages)
        .where(eq(schema.chatMessages.channelId, id))
    const sharesOf = (id: string) =>
      db
        .select()
        .from(schema.cloudShares)
        .where(eq(schema.cloudShares.nodeId, id))

    const mine = await upload(ids.a, "meeting.mp4", "recording")
    // Only an application a portal admin let post recordings may: the
    // cloud scope alone does not.
    const first = {
      id: mine.id,
      title: "週會",
      client_ref: crypto.randomUUID(),
    }
    expect((await post("share_recording_to_chat", bearer, first)).status).toBe(
      403
    )
    await db
      .update(schema.developerApps)
      .set({ postsRecordings: true })
      .where(eq(schema.developerApps.id, apps.cloud))
    const self = await post("share_recording_to_chat", bearer, {
      id: mine.id,
      title: "週會 @all https://portal.winlab.tw/cloud [x](y)",
      client_ref: `${TAG}-self`,
    })
    expect(self.status).toBe(200)
    const [own] = await db
      .select({ id: schema.chatChannels.id })
      .from(schema.chatChannels)
      .where(eq(schema.chatChannels.dmKey, `u:${ids.a}`))
    expect(self.body.channel_id).toBe(own.id)
    expect(await sharesOf(mine.id)).toEqual([])

    const [noted] = await messagesIn(self.body.channel_id)
    // The portal's words, with the title as plain words: no mention, link
    // or card beyond the file's own.
    expect(noted.body).toBe(
      "會議錄影：週會 all https portal winlab tw cloud x y"
    )
    expect(noted.refs).toEqual([{ kind: "file", id: mine.id }])
    const sent = { id: mine.id, group: `${TAG}-proj`, title: "週會" }
    for (let i = 0; i < 2; i++) {
      const answer = await post("share_recording_to_chat", bearer, {
        ...sent,
        client_ref: `${TAG}-proj`,
      })
      expect(answer.status).toBe(200)
    }
    const posted = await messagesIn(project)
    expect(posted.length).toBe(1)
    expect(posted[0].authorUserId).toBe(ids.a)
    expect(posted[0].origin).toBe("agent")
    expect(posted[0].refs).toEqual([{ kind: "file", id: mine.id }])
    const shared = await sharesOf(mine.id)
    expect(shared.map((x) => [x.groupId, x.role])).toEqual([
      [`${TAG}-proj-id`, "viewer"],
    ])

    // Not a channel a is in, not a's file, not a file: nothing is shared.
    const refused = [
      { ...sent, group: `${TAG}-other` },
      { ...sent, group: `${TAG}-nowhere` },
      { ...sent, id: (await upload(ids.b, "theirs.mp4", "b")).id },
    ]
    for (const input of refused) {
      const answer = await post("share_recording_to_chat", bearer, {
        ...input,
        client_ref: crypto.randomUUID(),
      })
      expect(answer.status).toBe(400)
    }
    expect((await sharesOf(mine.id)).length).toBe(1)
    const folder = await post("create_folder", bearer, {
      name: "Meet 錄影",
      folder_id: null,
    })
    const notFile = await post("share_recording_to_chat", bearer, {
      id: folder.body.id,
      title: "x",
      client_ref: crypto.randomUUID(),
    })
    expect(notFile.status).toBe(400)

    // A note alone goes only to the member's own dm.
    const note = {
      title: "週會",
      reason: "no_space",
      client_ref: crypto.randomUUID(),
    }
    const alone = await post("share_recording_to_chat", bearer, note)
    expect(alone.status).toBe(200)
    expect(alone.body.channel_id).toBe(own.id)
    // Mailed to the member alone, without the meeting's title; once.
    const mails = await db
      .select()
      .from(schema.mailOutbox)
      .where(eq(schema.mailOutbox.kind, "cloud_recording"))
    const toA = mails.filter((m) => m.to.includes(`a@${TAG}.test`))
    expect(toA.length).toBe(1)
    expect(toA[0].to).toEqual([`a@${TAG}.test`])
    expect(toA[0].text).not.toContain("週會")
    expect(
      (await post("share_recording_to_chat", bearer, note)).body.message_id
    ).toBe(alone.body.message_id)
    expect(
      (
        await db
          .select()
          .from(schema.mailOutbox)
          .where(eq(schema.mailOutbox.kind, "cloud_recording"))
      ).filter((m) => m.to.includes(`a@${TAG}.test`)).length
    ).toBe(1)
    const said = (await messagesIn(own.id)).map((m) => m.body)
    expect(said).toContain(
      "會議錄影「週會」沒存進你的雲端（雲端空間不夠），先留在原本的地方，沒有刪除。"
    )
    // A reason with a file, or neither, is refused.
    for (const input of [
      { ...note, id: mine.id },
      { title: "週會", client_ref: crypto.randomUUID() },
    ])
      expect(
        (await post("share_recording_to_chat", bearer, input)).status
      ).toBe(400)
    const toGroup = await post("share_recording_to_chat", bearer, {
      ...note,
      group: `${TAG}-proj`,
      client_ref: crypto.randomUUID(),
    })
    expect(toGroup.status).toBe(400)
  }
)

test.skipIf(!url)(
  "a cloud token follows its own upload to the file it became",
  async () => {
    const bearer = await token()
    const started = await post("start_file_upload", bearer, {
      name: "long-meeting.mp4",
      folder_id: null,
      size: 5,
    })
    expect(started.status).toBe(200)
    const id = started.body.upload_id
    const open = await post("get_file_upload", bearer, { upload_id: id })
    expect(open.body).toMatchObject({ state: "open", size: 5 })
    const someoneElse = await token({ sub: sub("b") })
    const theirs = await post("get_file_upload", someoneElse, { upload_id: id })
    expect(theirs.body).toEqual({ state: "gone" })

    const sha256 = createHash("sha256").update("hello").digest("hex")
    await f.completeUpload({ id, size: 5, sha256 })
    const done = await post("get_file_upload", bearer, { upload_id: id })
    expect(done.body).toMatchObject({
      state: "done",
      file: { name: "long-meeting.mp4", size: 5, sha256 },
    })
    const info = await post("get_file_info", bearer, { id: done.body.file.id })
    expect(info.status).toBe(200)
    expect(
      (await post("get_file_upload", someoneElse, { upload_id: id })).body
    ).toEqual({ state: "gone" })
  }
)
