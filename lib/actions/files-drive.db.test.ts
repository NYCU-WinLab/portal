import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

// The cloud as a network drive (issue 720): WebDAV requests to the real file
// service, which asks the portal's own /api/cloud/drive route, against a
// real, migrated Postgres named by FILES_TEST_DATABASE_URL. Skipped without
// a database.
const url = process.env.FILES_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= "files-test-secret"
process.env.BETTER_AUTH_URL = "https://portal.test"

const TAG = `drive${randomBytes(3).toString("hex")}`
const KEYS = ["owner", "viewer", "editor"]
const sub = (key: string) => `${TAG}-sub-${key}`
/** One project group, with the owner and the editor in it (issue 786). */
const PROJECT = {
  id: `${TAG}-gid`,
  name: `${TAG}-project`,
  label: "雷達",
  gitlabPath: null,
  members: [],
  unmailable: [],
  memberIds: [sub("owner"), sub("editor")],
}

if (url) {
  const keycloak = await import("@/lib/keycloak")
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    enabledAccountIds: async () => new Set(KEYS.map(sub)),
    systemAccountIds: async () => new Set<string>(),
    projectGroups: async () => [PROJECT],
    getKeycloakUserGroupPaths: async (id: string) =>
      PROJECT.memberIds.includes(id)
        ? [`/winlab-projects/${PROJECT.name}`]
        : [],
  }))
  const auth = await import("@/lib/auth/member")
  mock.module("@/lib/auth/member", () => ({
    ...auth,
    isLabMember: async () => true,
    isLabMemberNow: async () => true,
  }))
}

const { db } = await import("@/lib/db")
const { and, eq, inArray, isNotNull, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { runAction } = await import("@/lib/actions/define")
const f = await import("@/lib/actions/files")
const s = await import("@/lib/actions/files-share")
const d = await import("@/lib/actions/files-drive")
const { parseKeys } = await import("@/files/ticket")
const { createFileService } = await import("@/files/server")
const { DirectoryStorage } = await import("@/files/storage")
const { POST: receiptRoute } = await import("@/app/api/cloud/receipts/route")
const { POST: driveRoute } = await import("@/app/api/cloud/drive/route")

type Actor = { userId: string; via: "web" }
const me: Record<string, Actor> = {}
const login: Record<string, { user: string; password: string }> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown = {}) =>
  runAction(action as never, actor, input) as Promise<O>

let base = ""
let root = ""
let close = () => {}

const MINE = encodeURIComponent("我的檔案")
const SHARED = encodeURIComponent("共用")
const path = (...names: string[]) =>
  "/" + names.map((n) => encodeURIComponent(n)).join("/")

/** One WebDAV request as a member, from an address of its own. */
function dav(
  who: string,
  method: string,
  at: string,
  init: { body?: string; headers?: Record<string, string> } = {}
) {
  const { user, password } = login[who]
  return fetch(`${base}${at}`, {
    method,
    body: init.body,
    headers: {
      authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
      "x-forwarded-for": `10.0.0.${KEYS.indexOf(who) + 1}`,
      ...init.headers,
    },
  })
}
const names = async (who: string, at: string) => {
  const text = await (
    await dav(who, "PROPFIND", at, { headers: { depth: "1" } })
  ).text()
  return [...text.matchAll(/<D:displayname>([^<]*)<\/D:displayname>/g)]
    .slice(1)
    .map((m) => m[1])
}
const top = (actor: Actor) =>
  run<{ entries: { id: string; name: string; size: number }[] }>(
    f.listFiles,
    actor,
    { folder_id: null }
  )
const trash = (actor: Actor) =>
  run<{ entries: { id: string; name: string; size: number }[] }>(
    f.listTrash,
    actor
  )

beforeAll(async () => {
  if (!url) return
  root = await mkdtemp(join(tmpdir(), "drive-test-"))
  const key = `t:${randomBytes(32).toString("base64")}`
  process.env.FILES_KEYS = key
  const portal = Bun.serve({
    port: 0,
    fetch: (r) =>
      new URL(r.url).pathname.endsWith("/drive")
        ? driveRoute(r)
        : receiptRoute(r),
  })
  const storage = new DirectoryStorage(root)
  await storage.init()
  const { server, start, stop } = createFileService({
    storage,
    keys: parseKeys(key),
    url: "http://files.test",
    portalOrigin: "https://portal.test",
    receiptsUrl: `http://127.0.0.1:${portal.port}/api/cloud/receipts`,
    driveUrl: `http://127.0.0.1:${portal.port}/api/cloud/drive`,
    receiptEvery: 200,
    hopFile: null,
    log: () => {},
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.FILES_URL = base
  start()
  for (let i = 0; i < 100 && !(await fetch(`${base}/healthz`)).ok; i += 1)
    await Bun.sleep(50)
  close = () => {
    stop()
    server.close()
    portal.stop(true)
  }
  for (const key of KEYS) {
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
    me[key] = { userId: row.id, via: "web" }
    const made = await run<{ password: string; user: string }>(
      d.createDrivePassword,
      me[key],
      { name: "laptop" }
    )
    login[key] = { user: made.user, password: made.password }
  }
})

afterAll(async () => {
  if (!url) return
  close()
  const ids = Object.values(me).map((a) => a.userId)
  const spaces = db
    .select({ id: schema.cloudSpaces.id })
    .from(schema.cloudSpaces)
    .where(
      sql`${schema.cloudSpaces.userId} in ${ids} or ${schema.cloudSpaces.groupId} = ${PROJECT.id}`
    )
  await db
    .delete(schema.cloudUploads)
    .where(inArray(schema.cloudUploads.spaceId, spaces))
  await db
    .delete(schema.cloudEvents)
    .where(inArray(schema.cloudEvents.spaceId, spaces))
  await db
    .delete(schema.cloudNodes)
    .where(inArray(schema.cloudNodes.spaceId, spaces))
  await db
    .delete(schema.cloudSpaces)
    .where(
      sql`${schema.cloudSpaces.userId} in ${ids} or ${schema.cloudSpaces.groupId} = ${PROJECT.id}`
    )
  await db.delete(schema.user).where(inArray(schema.user.id, ids))
  await rm(root, { recursive: true, force: true })
})

test.skipIf(!url)("signing in", async () => {
  const none = await fetch(`${base}/`, { method: "PROPFIND" })
  expect(none.status).toBe(401)
  expect(none.headers.get("www-authenticate")).toContain("Basic")
  // OPTIONS answers before sign-in: Explorer asks it first.
  const options = await fetch(`${base}/`, { method: "OPTIONS" })
  expect(options.headers.get("dav")).toBe("1, 2")

  // Dashes, spaces and case do not matter; the user name must be theirs.
  const { user, password } = login.owner
  login.loose = {
    user: user.toUpperCase(),
    password: password.replaceAll("-", " ").toLowerCase(),
  }
  expect(
    (await dav("loose", "PROPFIND", "/", { headers: { depth: "0" } })).status
  ).toBe(207)
  login.wrong = { user: login.viewer.user, password }
  expect((await dav("wrong", "PROPFIND", "/")).status).toBe(401)

  expect(await names("owner", "/")).toEqual(["我的檔案", "共用", "專案"])
  const listed = await run<{
    passwords: { id: string; lastUsedAt: Date | null }[]
  }>(d.listDrivePasswords, me.owner)
  expect(listed.passwords).toHaveLength(1)
  expect(listed.passwords[0].lastUsedAt).not.toBeNull()
})

test.skipIf(!url)("files through the drive, as on the web", async () => {
  const docs = path("我的檔案", "文件")
  expect((await dav("owner", "MKCOL", docs)).status).toBe(201)
  expect((await dav("owner", "MKCOL", docs)).status).toBe(405)
  expect((await top(me.owner)).entries.map((e) => e.name)).toEqual(["文件"])

  // As Finder and Explorer write: an empty file, then its bytes.
  const a = path("我的檔案", "文件", "a.txt")
  expect((await dav("owner", "PUT", a, { body: "" })).status).toBe(201)
  expect((await dav("owner", "PUT", a, { body: "hello" })).status).toBe(204)
  expect(await (await dav("owner", "GET", a)).text()).toBe("hello")
  // The empty first version is not kept.
  expect((await trash(me.owner)).entries).toEqual([])

  // Writing again keeps the file and puts its earlier bytes in the trash.
  const [before] = (
    await run<{ entries: { id: string }[] }>(f.listFiles, me.owner, {
      folder_id: (await top(me.owner)).entries[0].id,
    })
  ).entries
  expect((await dav("owner", "PUT", a, { body: "world!" })).status).toBe(204)
  const [after] = (
    await run<{ entries: { id: string; size: number }[] }>(
      f.listFiles,
      me.owner,
      {
        folder_id: (await top(me.owner)).entries[0].id,
      }
    )
  ).entries
  expect(after.id).toBe(before.id)
  expect(after.size).toBe(6)
  expect((await trash(me.owner)).entries.map((e) => [e.name, e.size])).toEqual([
    ["a.txt", 5],
  ])

  const part = await dav("owner", "GET", a, { headers: { range: "bytes=1-3" } })
  expect(part.status).toBe(206)
  expect(await part.text()).toBe("orl")

  // Finder's own files stay beside the cloud, never in it.
  const litter = path("我的檔案", "文件", "._a.txt")
  expect((await dav("owner", "PUT", litter, { body: "xattr" })).status).toBe(
    201
  )
  expect(await (await dav("owner", "GET", litter)).text()).toBe("xattr")
  expect(await names("owner", docs)).toEqual(["a.txt", "._a.txt"])
  expect(await names("viewer", path("我的檔案"))).toEqual([])
  const rows = await db
    .select({ name: schema.cloudNodes.name })
    .from(schema.cloudNodes)
    .where(eq(schema.cloudNodes.name, "._a.txt"))
  expect(rows).toEqual([])

  // Rename, then move to the top under another name.
  const b = path("我的檔案", "文件", "b.txt")
  expect(
    (await dav("owner", "MOVE", a, { headers: { destination: `${base}${b}` } }))
      .status
  ).toBe(201)
  const c = path("我的檔案", "c.txt")
  expect(
    (await dav("owner", "MOVE", b, { headers: { destination: c } })).status
  ).toBe(201)
  expect(await names("owner", path("我的檔案"))).toEqual(["文件", "c.txt"])

  // Copy, then move onto it: refused without Overwrite, else the old one
  // goes to the trash.
  const copy = path("我的檔案", "文件", "copy.txt")
  expect(
    (await dav("owner", "COPY", c, { headers: { destination: copy } })).status
  ).toBe(201)
  expect(await (await dav("owner", "GET", copy)).text()).toBe("world!")
  expect(
    (
      await dav("owner", "MOVE", c, {
        headers: { destination: copy, overwrite: "F" },
      })
    ).status
  ).toBe(412)
  expect(
    (await dav("owner", "MOVE", c, { headers: { destination: copy } })).status
  ).toBe(204)

  // A refused overwrite changes nothing: moving a file onto the folder it
  // sits in is refused, and that folder is not trashed on the way.
  const keep = path("我的檔案", "文件", "keep.txt")
  expect((await dav("owner", "PUT", keep, { body: "keep" })).status).toBe(201)
  expect(
    (await dav("owner", "MOVE", keep, { headers: { destination: docs } }))
      .status
  ).toBe(403)
  expect((await dav("owner", "PROPFIND", docs)).status).toBe(207)
  expect(await (await dav("owner", "GET", keep)).text()).toBe("keep")

  // Deleting goes to the trash too.
  expect((await dav("owner", "DELETE", docs)).status).toBe(204)
  expect((await dav("owner", "PROPFIND", docs)).status).toBe(404)
  expect((await trash(me.owner)).entries.map((e) => e.name).sort()).toEqual([
    "a.txt",
    "copy.txt",
    "文件",
  ])

  // Every open is in the file log, once an hour per file: c.txt is a.txt
  // renamed, so it is there once.
  const opened = await db
    .select({ name: schema.cloudEvents.nodeName })
    .from(schema.cloudEvents)
    .where(
      and(
        eq(schema.cloudEvents.actorId, me.owner.userId),
        eq(schema.cloudEvents.kind, "download")
      )
    )
  expect(opened.map((e) => e.name).sort()).toEqual([
    "a.txt",
    "copy.txt",
    "keep.txt",
  ])
})

test.skipIf(!url)("shared folders keep their roles", async () => {
  const dir = await run<{ id: string }>(f.createFolder, me.owner, {
    folder_id: null,
    name: "專案",
  })
  await run(f.uploadFile, me.owner, {
    folder_id: dir.id,
    name: "plan.md",
    base64: Buffer.from("# plan").toString("base64"),
  })
  await run(s.shareFile, me.owner, {
    id: dir.id,
    user_id: me.viewer.userId,
    role: "viewer",
  })
  await run(s.shareFile, me.owner, {
    id: dir.id,
    user_id: me.editor.userId,
    role: "editor",
  })
  expect(await names("viewer", path("共用"))).toEqual(["專案"])
  const plan = path("共用", "專案", "plan.md")
  expect(await (await dav("viewer", "GET", plan)).text()).toBe("# plan")
  expect((await dav("viewer", "PUT", plan, { body: "no" })).status).toBe(403)
  expect((await dav("viewer", "DELETE", plan)).status).toBe(403)

  const note = path("共用", "專案", "note.txt")
  expect(
    (await dav("editor", "PUT", note, { body: "from editor" })).status
  ).toBe(201)
  const inside = await run<{ entries: { name: string }[] }>(
    f.listFiles,
    me.owner,
    {
      folder_id: dir.id,
    }
  )
  expect(inside.entries.map((e) => e.name)).toEqual(["note.txt", "plan.md"])
  // Nothing is written at the top of 共用, or at the root.
  expect(
    (await dav("editor", "PUT", path("共用", "x.txt"), { body: "x" })).status
  ).toBe(403)
  expect((await dav("editor", "MKCOL", path("x"))).status).toBe(403)
  expect(MINE && SHARED).toBeTruthy()
})

test.skipIf(!url)("quota, revoking and failed sign-ins", async () => {
  process.env.FILES_MAX_MEMBER_GB = String(1000 / 1024 ** 3)
  try {
    const big = path("我的檔案", "big.bin")
    expect(
      (await dav("editor", "PUT", big, { body: "x".repeat(2000) })).status
    ).toBe(507)
    expect((await top(me.editor)).entries).toEqual([])
  } finally {
    delete process.env.FILES_MAX_MEMBER_GB
  }

  const [mine] = (
    await run<{ passwords: { id: string }[] }>(d.listDrivePasswords, me.viewer)
  ).passwords
  await run(d.revokeDrivePassword, me.viewer, { id: mine.id })
  expect((await dav("viewer", "PROPFIND", "/")).status).toBe(401)
  const revoked = await db
    .select({ id: schema.cloudDrivePasswords.id })
    .from(schema.cloudDrivePasswords)
    .where(
      and(
        eq(schema.cloudDrivePasswords.userId, me.viewer.userId),
        isNotNull(schema.cloudDrivePasswords.revokedAt)
      )
    )
  expect(revoked).toHaveLength(1)

  // Ten failures from one address close it for a while; others go on.
  login.guess = { user: login.owner.user, password: "AAAA-AAAA-AAAA-AAAA-AAAA" }
  const guess = (ip: string) =>
    fetch(`${base}/`, {
      method: "PROPFIND",
      headers: {
        authorization: `Basic ${Buffer.from(`nobody-${ip}:AAAA-AAAA-AAAA-AAAA-AAAA`).toString("base64")}`,
        "x-forwarded-for": ip,
      },
    })
  for (let i = 0; i < 10; i += 1)
    expect((await guess("10.9.9.9")).status).toBe(401)
  expect((await guess("10.9.9.9")).status).toBe(429)
  expect((await dav("owner", "PROPFIND", "/")).status).toBe(207)
})

test.skipIf(!url)(
  "a project's folder, and read only once archived",
  async () => {
    const p = await import("@/lib/actions/files-projects")
    const userOf = new Map(KEYS.map((key) => [sub(key), me[key].userId]))
    await db.transaction((tx) =>
      p.syncProjectSpaces(tx, [PROJECT], userOf, true)
    )
    expect(await names("editor", path("專案"))).toEqual(["雷達"])
    const doc = path("專案", "雷達", "doc.txt")
    expect((await dav("editor", "PUT", doc, { body: "together" })).status).toBe(
      201
    )
    expect(await (await dav("owner", "GET", doc)).text()).toBe("together")
    // The project's own folder neither moves nor goes.
    expect((await dav("owner", "DELETE", path("專案", "雷達"))).status).toBe(
      403
    )

    await db
      .update(schema.cloudSpaces)
      .set({ archivedAt: new Date(), archivedBy: me.owner.userId })
      .where(eq(schema.cloudSpaces.groupId, PROJECT.id))
    expect(await (await dav("editor", "GET", doc)).text()).toBe("together")
    expect((await dav("editor", "PUT", doc, { body: "later" })).status).toBe(
      403
    )
    expect((await dav("editor", "DELETE", doc)).status).toBe(403)
    expect(
      (await dav("owner", "MKCOL", path("專案", "雷達", "more"))).status
    ).toBe(403)
  }
)
