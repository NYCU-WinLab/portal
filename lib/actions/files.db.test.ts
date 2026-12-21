import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { RateLimited } from "@/lib/refusal"

// The lab's own cloud (issue 667) against a real, migrated Postgres named by
// FILES_TEST_DATABASE_URL and the real file service on a temporary folder,
// with its receipts coming back through the portal's own route. Skipped
// without a database.
const url = process.env.FILES_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url
process.env.BETTER_AUTH_SECRET ??= "files-test-secret"
process.env.BETTER_AUTH_URL = "https://portal.test"

const TAG = `cloud${randomBytes(3).toString("hex")}`
const PROJECT = { id: `${TAG}-gid`, name: `${TAG}-project`, label: "衛星" }
const KEYS = ["owner", "editor", "viewer", "member", "outsider", "robot"]
const sub = (key: string) => `${TAG}-sub-${key}`
/** What Keycloak says now; tests change it. */
const keycloakNow = { inProject: new Set<string>(), down: false, gone: false }

if (url) {
  const keycloak = await import("@/lib/keycloak")
  const up = <T>(value: T) => {
    if (keycloakNow.down) throw new Error("Keycloak is down")
    return value
  }
  mock.module("@/lib/keycloak", () => ({
    ...keycloak,
    enabledAccountIds: async () => new Set(KEYS.map(sub)),
    systemAccountIds: async () => new Set([sub("robot")]),
    projectGroups: async () =>
      up(
        keycloakNow.gone
          ? []
          : [
              {
                ...PROJECT,
                gitlabPath: null,
                members: [],
                unmailable: [],
                memberIds: [...keycloakNow.inProject],
              },
            ]
      ),
    projectGroupMemberIds: async (id: string) =>
      up(
        id === PROJECT.id && !keycloakNow.gone
          ? [...keycloakNow.inProject]
          : null
      ),
    getKeycloakUserGroupPaths: async (id: string) =>
      up(
        keycloakNow.inProject.has(id)
          ? [`/winlab-projects/${PROJECT.name}`]
          : []
      ),
  }))
}

const inChat = new Map<string, Uint8Array>()
if (url) {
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
      put: async (id: string, files: { body: Uint8Array }[]) =>
        void inChat.set(id, files[0].body),
      remove: async (id: string) => void inChat.delete(id),
    },
  }))
}

const { db } = await import("@/lib/db")
const { and, eq, inArray, sql } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const f = await import("@/lib/actions/files")
const s = await import("@/lib/actions/files-share")
const space = await import("@/lib/actions/files-space")
const { parseKeys, signTicket } = await import("@/files/ticket")
const { createFileService } = await import("@/files/server")
const { DirectoryStorage } = await import("@/files/storage")
const { POST: receiptRoute } = await import("@/app/api/cloud/receipts/route")

type Actor = { userId: string; via: "web" | "mcp"; agent?: "account" }
type Entry = { id: string; name: string; kind: string; size: number }
type List = {
  role: string
  trail: { id: string; name: string }[]
  entries: (Entry & { shared: boolean })[]
  project: { folder_id: string; archived: boolean; can_archive: boolean } | null
}
type Started = { upload_id: string; url: string; ticket: string }
type Shares = {
  shares: { share_id: string; name: string; role: string }[]
  link: { url: string } | null
}

const me: Record<string, Actor> = {}
const run = <O>(action: unknown, actor: Actor, input: unknown = {}) =>
  runAction(action as never, actor, input) as Promise<O>
async function refused(promise: Promise<unknown>, message?: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  if (message) expect((error as Error).message).toContain(message)
}
const gone = (promise: Promise<unknown>) => refused(promise, "找不到")

const folder = (actor: Actor, name: string, folder_id: string | null = null) =>
  run<Entry>(f.createFolder, actor, { name, folder_id })
const put = (
  actor: Actor,
  name: string,
  text: string,
  folder_id: string | null = null
) =>
  run<Entry>(f.uploadFile, actor, {
    name,
    folder_id,
    base64: Buffer.from(text).toString("base64"),
  })
const read = async (actor: Actor, id: string) =>
  Buffer.from(
    (await run<{ base64: string }>(f.getFile, actor, { id })).base64,
    "base64"
  ).toString()
const list = (actor: Actor, folder_id: string | null = null) =>
  run<List>(f.listFiles, actor, { folder_id })
const names = async (actor: Actor, folder_id: string | null = null) =>
  (await list(actor, folder_id)).entries.map((e) => e.name)
const share = (id: string, input: object) =>
  run<Shares>(s.shareFile, me.owner, { id, ...input })

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return
    await Bun.sleep(50)
  }
  throw new Error("Waited 5 seconds")
}

let root: string
let close = () => {}
const objects = async () =>
  (await readdir(join(root, "objects"), { recursive: true })).filter((n) =>
    /[0-9a-f]{32}$/.test(n)
  )
const objectOf = async (id: string) =>
  (
    await db
      .select({ object: schema.cloudNodes.objectId })
      .from(schema.cloudNodes)
      .where(eq(schema.cloudNodes.id, id))
  )[0]?.object
const stored = async (object: string) =>
  (await objects()).some((path) => path.endsWith(object))

beforeAll(async () => {
  if (!url) return
  root = await mkdtemp(join(tmpdir(), "cloud-test-"))
  const key = `t:${randomBytes(32).toString("base64")}`
  process.env.FILES_KEYS = key
  const portal = Bun.serve({ port: 0, fetch: (r) => receiptRoute(r) })
  const storage = new DirectoryStorage(root)
  await storage.init()
  const config = {
    storage,
    keys: parseKeys(key),
    url: "http://files.test",
    portalOrigin: "https://portal.test",
    receiptsUrl: `http://127.0.0.1:${portal.port}/api/cloud/receipts`,
    receiptEvery: 200,
    hopFile: null,
    log: () => {},
  }
  const { server, start, stop } = createFileService(config)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  process.env.FILES_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  start()
  await until(async () => (await fetch(`${process.env.FILES_URL}/healthz`)).ok)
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
    .delete(schema.cloudNodes)
    .where(inArray(schema.cloudNodes.spaceId, spaces))
  await db
    .delete(schema.cloudSpaces)
    .where(
      sql`${schema.cloudSpaces.userId} in ${ids} or ${schema.cloudSpaces.groupId} = ${PROJECT.id}`
    )
  await db.delete(schema.admins).where(inArray(schema.admins.userId, ids))
  await db.delete(schema.cloudWarnings)
  await db
    .delete(schema.mailOutbox)
    .where(inArray(schema.mailOutbox.kind, ["cloud_space", "cloud_volume"]))
  await db.delete(schema.cloudAccessEvents)
  await db.delete(schema.user).where(inArray(schema.user.id, ids))
  await rm(root, { recursive: true, force: true })
})

test.skipIf(!url)("a member's own files, start to end", async () => {
  const { owner } = me
  expect(await names(owner)).toEqual([])
  const docs = await folder(owner, "文件")
  await refused(folder(owner, "文件"), "同名")
  const file = await put(owner, "Notes.txt", "hello", docs.id)
  expect(await read(owner, file.id)).toBe("hello")
  // The same name, in any case, gets a number; nothing is replaced.
  const second = await put(owner, "notes.txt", "other", docs.id)
  expect(second.name).toBe("notes (2).txt")
  expect(await read(owner, file.id)).toBe("hello")
  await refused(
    run(f.renameFile, owner, { id: second.id, name: "NOTES.txt" }),
    "同名"
  )
  const renamed = await run<Entry>(f.renameFile, owner, {
    id: second.id,
    name: "b.txt",
  })
  expect(renamed.name).toBe("b.txt")
  await run(f.moveFile, owner, { id: second.id })
  expect(await names(owner)).toEqual(["文件", "b.txt"])
  expect(await names(owner, docs.id)).toEqual(["Notes.txt"])

  // A download address works on its own, and only as a download.
  const { url: address } = await run<{ url: string }>(
    f.getFileDownload,
    owner,
    { id: file.id }
  )
  const response = await fetch(address)
  expect(await response.text()).toBe("hello")
  expect(response.headers.get("content-disposition")).toContain("attachment")
})

test.skipIf(!url)("a folder cannot go inside itself", async () => {
  const a = await folder(me.owner, "a")
  const b = await folder(me.owner, "b", a.id)
  for (const folder_id of [a.id, b.id])
    await refused(run(f.moveFile, me.owner, { id: a.id, folder_id }), "自己")
  // Two moves at once that would make a loop together: one is refused.
  const c = await folder(me.owner, "c")
  const d = await folder(me.owner, "d")
  const results = await Promise.allSettled([
    run(f.moveFile, me.owner, { id: c.id, folder_id: d.id }),
    run(f.moveFile, me.owner, { id: d.id, folder_id: c.id }),
  ])
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
})

test.skipIf(!url)(
  "names that hide or look like paths are refused",
  async () => {
    const bad = ["../x", "a/b", "a\\b", ".", "..", "  ", "a‮txt.exe", "a\u0000"]
    for (const name of bad) {
      const error = await folder(me.owner, name).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
    }
  }
)

test.skipIf(!url)("each role does what it may and no more", async () => {
  const { owner, editor, viewer, outsider } = me
  const top = await folder(owner, "專案")
  const shared = await folder(owner, "共用", top.id)
  const file = await put(owner, "plan.txt", "v1", shared.id)
  await share(shared.id, { user_id: viewer.userId, role: "viewer" })
  await share(shared.id, { user_id: editor.userId, role: "editor" })

  // Only what is shared itself says so, not what is in it.
  expect((await list(owner, top.id)).entries).toMatchObject([
    { id: shared.id, shared: true },
  ])
  expect((await list(owner, shared.id)).entries).toMatchObject([
    { id: file.id, shared: false },
  ])

  // Seen from the shared folder down; what is above it stays unknown.
  const seen = await list(viewer, shared.id)
  expect(seen.role).toBe("viewer")
  expect(seen.trail.map((t) => t.name)).toEqual(["共用"])
  await gone(list(viewer, top.id))
  const { entries } = await run<{ entries: (Entry & { role: string })[] }>(
    f.listSharedFiles,
    viewer
  )
  expect(entries).toMatchObject([{ id: shared.id, role: "viewer" }])

  expect(await read(viewer, file.id)).toBe("v1")
  const changes = (actor: Actor) => [
    () => run(f.renameFile, actor, { id: file.id, name: "x.txt" }),
    () => run(f.moveFile, actor, { id: file.id }),
    () => run(f.deleteFile, actor, { id: file.id }),
    () => put(actor, "new.txt", "n", shared.id),
    () => folder(actor, "new", shared.id),
    () =>
      run(f.startFileUpload, actor, {
        folder_id: shared.id,
        name: "n",
        size: 1,
      }),
  ]
  const owning = (actor: Actor) => [
    () => run(s.listFileShares, actor, { id: file.id }),
    () =>
      run(s.shareFile, actor, {
        id: file.id,
        user_id: outsider.userId,
        role: "viewer",
      }),
    () => run(s.createFileLink, actor, { id: file.id }),
    () => run(s.removeFileLink, actor, { id: file.id }),
  ]
  for (const call of changes(viewer)) await refused(call(), "檢視")
  for (const call of owning(viewer)) await refused(call(), "擁有者")
  for (const call of owning(editor)) await refused(call(), "擁有者")
  // To someone else it does not exist, whatever they try.
  for (const call of [
    ...changes(outsider),
    ...owning(outsider),
    () => read(outsider, file.id),
    () => run(f.getFileDownload, outsider, { id: file.id }),
    () => list(outsider, shared.id),
  ])
    await gone(call())

  // What an editor adds is in the owner's space and fills the owner's.
  const added = await put(editor, "from-editor.txt", "e", shared.id)
  expect(await read(owner, added.id)).toBe("e")
  await refused(run(f.moveFile, editor, { id: added.id }), "別人")
  await run(f.deleteFile, editor, { id: added.id })
  await refused(run(f.purgeFile, editor, { id: added.id }), "擁有者")
  await run(f.restoreFile, editor, { id: added.id })

  // Ending the share ends it at once.
  const { shares } = await run<Shares>(s.listFileShares, owner, {
    id: shared.id,
  })
  for (const { share_id } of shares)
    await run(s.unshareFile, owner, { id: shared.id, share_id })
  await gone(read(viewer, file.id))
  await gone(put(editor, "late.txt", "l", shared.id))
})

test.skipIf(!url)("a project group follows Keycloak", async () => {
  const { owner, member } = me
  const dir = await folder(owner, "群組資料夾")
  const file = await put(owner, "g.txt", "group", dir.id)
  await share(dir.id, { group: PROJECT.name, role: "editor" })
  await gone(read(member, file.id))

  keycloakNow.inProject.add(sub("member"))
  expect(await read(member, file.id)).toBe("group")
  await put(member, "m.txt", "m", dir.id)

  // Down: the group's files close, a member's own stay open.
  keycloakNow.down = true
  await gone(read(member, file.id))
  expect(await read(owner, file.id)).toBe("group")
  keycloakNow.down = false

  keycloakNow.inProject.delete(sub("member"))
  await gone(read(member, file.id))
  await gone(put(member, "late.txt", "l", dir.id))
})

test.skipIf(!url)("test accounts and people never meet", async () => {
  const file = await put(me.owner, "people.txt", "p")
  await gone(share(file.id, { user_id: me.robot.userId, role: "viewer" }))
  const theirs = await put(me.robot, "robot.txt", "r")
  const from = (input: object) =>
    run(s.shareFile, me.robot, { id: theirs.id, role: "viewer", ...input })
  await gone(from({ user_id: me.owner.userId }))
  await refused(from({ group: PROJECT.name }), "測試帳號")
  await refused(run(f.listFiles, { ...me.owner, agent: "account" }, {}))
})

test.skipIf(!url)("a large upload arrives by receipt", async () => {
  const body = randomBytes(300_000)
  const started = await run<Started>(f.startFileUpload, me.owner, {
    name: "big.bin",
    size: body.length,
  })
  // Someone else cannot renew or cancel it.
  for (const action of [f.renewFileUpload, f.cancelFileUpload])
    await gone(run(action, me.editor, { upload_id: started.upload_id }))
  const tus = { "tus-resumable": "1.0.0" }
  const type = { "content-type": "application/offset+octet-stream" }
  const first = await fetch(started.url, {
    method: "POST",
    headers: {
      ...tus,
      ...type,
      authorization: `Bearer ${started.ticket}`,
      "upload-length": String(body.length),
    },
    body: body.subarray(0, 100_000),
  })
  expect(first.status).toBe(201)
  expect(await names(me.owner)).not.toContain("big.bin")
  const { ticket } = await run<Started>(f.renewFileUpload, me.owner, {
    upload_id: started.upload_id,
  })
  const rest = await fetch(`${started.url}/${started.upload_id}`, {
    method: "PATCH",
    headers: {
      ...tus,
      ...type,
      authorization: `Bearer ${ticket}`,
      "upload-offset": "100000",
    },
    body: body.subarray(100_000),
  })
  expect(rest.status).toBe(204)
  await until(async () => (await names(me.owner)).includes("big.bin"))
  const entry = (await list(me.owner)).entries.find(
    (e) => e.name === "big.bin"
  )!
  const got = await run<{ sha256: string; size: number }>(
    f.getFileDownload,
    me.owner,
    { id: entry.id }
  )
  expect(got).toMatchObject({
    size: body.length,
    sha256: createHash("sha256").update(body).digest("hex"),
  })

  // The same receipt again changes nothing; an unknown one is gone.
  const again = { id: started.upload_id, size: 1, sha256: "0".repeat(64) }
  expect((await f.completeUpload(again)).state).toBe("stored")
  expect((await f.completeUpload({ ...again, id: "0".repeat(32) })).state).toBe(
    "gone"
  )
  const forged = await receiptRoute(
    new Request("http://x", {
      method: "POST",
      headers: {
        authorization: `Bearer ${await signTicket(
          parseKeys(`t:${randomBytes(32).toString("base64")}`),
          { op: "receipt", ...again }
        )}`,
      },
    })
  )
  expect(forged.status).toBe(401)
})

test.skipIf(!url)("a cancelled upload leaves nothing", async () => {
  const started = await run<Started>(f.startFileUpload, me.owner, {
    name: "never.bin",
    size: 10,
  })
  await run(f.cancelFileUpload, me.owner, { upload_id: started.upload_id })
  // Its ticket is still good, so the bytes may come: they are let go.
  const late = await fetch(started.url, {
    method: "POST",
    headers: {
      "tus-resumable": "1.0.0",
      "content-type": "application/offset+octet-stream",
      authorization: `Bearer ${started.ticket}`,
      "upload-length": "10",
    },
    body: "0123456789",
  })
  expect(late.status).toBe(201)
  await until(async () => !(await stored(started.upload_id)))
  expect(await names(me.owner)).not.toContain("never.bin")
})

test.skipIf(!url)("the trash hides, restores and purges", async () => {
  const { owner, viewer } = me
  const dir = await folder(owner, "舊的")
  const inner = await folder(owner, "裡面", dir.id)
  const file = await put(owner, "old.txt", "old", inner.id)
  await share(file.id, { user_id: viewer.userId, role: "viewer" })
  const { url: link } = await run<{ url: string }>(s.createFileLink, owner, {
    id: file.id,
  })
  const token = link.split("/").at(-1)!
  expect((await s.openLink(token))?.node.name).toBe("old.txt")

  await run(f.deleteFile, owner, { id: dir.id })
  // Deleted with its folder, for everyone and every way in.
  await gone(read(owner, file.id))
  await gone(read(viewer, file.id))
  expect(await s.openLink(token)).toBeNull()
  const shared = await run<{ entries: Entry[] }>(f.listSharedFiles, viewer)
  expect(shared.entries.map((e) => e.id)).not.toContain(file.id)

  // Its name was used meanwhile.
  await folder(owner, "舊的")
  const back = await run<Entry>(f.restoreFile, owner, { id: dir.id })
  expect(back.name).toBe("舊的 (2)")
  expect(await read(viewer, file.id)).toBe("old")

  const object = (await objectOf(file.id))!
  await gone(run(f.purgeFile, owner, { id: dir.id }))
  await run(f.deleteFile, owner, { id: dir.id })
  await run(f.purgeFile, owner, { id: dir.id })
  expect(await stored(object)).toBe(false)
  await gone(run(f.restoreFile, owner, { id: dir.id }))
})

test.skipIf(!url)("the sweep removes only what is old", async () => {
  const keep = await put(me.owner, "keep.txt", "k")
  const old = await put(me.owner, "drop.txt", "d")
  for (const { id } of [keep, old]) await run(f.deleteFile, me.owner, { id })
  await db
    .update(schema.cloudNodes)
    .set({ trashedAt: sql`now() - interval '31 days'` })
    .where(eq(schema.cloudNodes.id, old.id))
  const started = await run<Started>(f.startFileUpload, me.owner, {
    name: "late.bin",
    size: 5,
  })
  await db
    .update(schema.cloudUploads)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(schema.cloudUploads.id, started.upload_id))
  await f.sweepFiles()
  const { entries } = await run<{ entries: Entry[] }>(f.listTrash, me.owner)
  const left = entries.map((e) => e.id)
  expect(left).toContain(keep.id)
  expect(left).not.toContain(old.id)
  await gone(run(f.renewFileUpload, me.owner, { upload_id: started.upload_id }))
})

test.skipIf(!url)("the sweep deletes events older than 365 days", async () => {
  const file = await put(me.owner, "event.txt", "e")
  const row = (at: ReturnType<typeof sql>) => ({
    kind: "upload",
    nodeId: file.id,
    nodeName: "event.txt",
    spaceId: crypto.randomUUID(),
    detail: "sweep-test",
    at,
  })
  const [old, fresh] = await db
    .insert(schema.cloudEvents)
    .values([
      row(sql`now() - interval '366 days'`),
      row(sql`now() - interval '364 days'`),
    ])
    .returning({ id: schema.cloudEvents.id })
  await f.sweepFiles()
  const left = (
    await db
      .select({ id: schema.cloudEvents.id })
      .from(schema.cloudEvents)
      .where(eq(schema.cloudEvents.detail, "sweep-test"))
  ).map((e) => e.id)
  expect(left).toContain(fresh.id)
  expect(left).not.toContain(old.id)
})

test.skipIf(!url)("the daily list finds each file without Portal", async () => {
  const dir = await folder(me.owner, "清單")
  const file = await put(me.owner, 'a "b".txt', "listed", dir.id)
  const binned = await put(me.owner, "binned.txt", "b", dir.id)
  await run(f.deleteFile, me.owner, { id: binned.id })
  await f.writeManifest()
  const day = new Date().toISOString().slice(0, 10)
  const lines = (
    await readFile(join(root, "manifests", `${day}.jsonl`), "utf8")
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
  expect(lines).toContainEqual({
    id: await objectOf(file.id),
    owner: `${TAG}-owner`,
    path: '清單/a "b".txt',
    size: 6,
    sha256: createHash("sha256").update("listed").digest("hex"),
    trashed: false,
  })
  expect(lines.find((l) => l.path === "清單/binned.txt")?.trashed).toBe(true)

  // Two versions of the portal at once: one writes.
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('cloud_manifest'))`
    )
    expect(await f.writeManifest()).toBe(false)
  })
  expect(await f.writeManifest()).toBe(true)
})

test.skipIf(!url)("a link opens its folder and nothing beside it", async () => {
  const { owner } = me
  const dir = await folder(owner, "公開")
  const file = await put(owner, "in.txt", "in", dir.id)
  const beside = await put(owner, "beside.txt", "no")
  const make = (days?: number) =>
    run<{ url: string }>(s.createFileLink, owner, { id: dir.id, days })
  const { url: link } = await make()
  const token = link.split("/").at(-1)!
  const open = await s.openLink(token)
  expect(open?.entries.map((e) => e.name)).toEqual(["in.txt"])
  const inside = await s.openLink(token, file.id)
  expect(inside?.trail.map((t) => t.name)).toEqual(["公開", "in.txt"])
  const { url: address } = (await inside!.download())!
  expect(await (await fetch(address)).text()).toBe("in")

  expect(await s.openLink(token, beside.id)).toBeNull()
  expect(await s.openLink(token, "not-an-id")).toBeNull()
  // Another id, and the right id with another signature.
  for (const at of [0, 40]) {
    const other = token[at] === "0" ? "1" : "0"
    const changed = token.slice(0, at) + other + token.slice(at + 1)
    expect(await s.openLink(changed)).toBeNull()
  }

  // The same address until it ends; then never again.
  expect((await make(7)).url).toBe(link)
  await db
    .update(schema.cloudLinks)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(schema.cloudLinks.nodeId, dir.id))
  expect(await s.openLink(token)).toBeNull()
  const fresh = (await make()).url
  expect(fresh).not.toBe(link)
  expect(await s.openLink(token)).toBeNull()
  await run(s.removeFileLink, owner, { id: dir.id })
  expect(await s.openLink(fresh.split("/").at(-1)!)).toBeNull()
})

test.skipIf(!url)("a download and a link open each add one row", async () => {
  const usage = await import("@/lib/actions/files-usage")
  const { owner } = me
  const file = await put(owner, "counted.txt", "c")
  const since = new Date(Date.now() - 60_000)
  const mine = (kind: "download" | "link_open" | "link_download") =>
    usage.countAccess({ userId: owner.userId, kind, since })

  const before = await mine("download")
  await run(f.getFileDownload, owner, { id: file.id })
  expect(await mine("download")).toBe(before + 1)

  const { url: link } = await run<{ url: string }>(s.createFileLink, owner, {
    id: file.id,
  })
  const token = link.split("/").at(-1)!
  const linkId = (
    await db
      .select({ id: schema.cloudLinks.id })
      .from(schema.cloudLinks)
      .where(eq(schema.cloudLinks.nodeId, file.id))
  )[0].id
  const byLink = (kind: "link_open" | "link_download") =>
    usage.countAccess({ linkId, kind, since })
  const open = await s.openLink(token)
  expect(await byLink("link_open")).toBe(1)
  expect(await byLink("link_download")).toBe(0)
  await open!.download()
  expect(await byLink("link_download")).toBe(1)
  // The download route opens without counting a page view.
  await (await s.openLink(token, undefined, false))!.download()
  expect(await byLink("link_open")).toBe(1)
  expect(await byLink("link_download")).toBe(2)
  expect(await s.openLink("0".repeat(80))).toBeNull()

  // Rows past 30 days go with the next insert.
  const old = await db
    .insert(schema.cloudAccessEvents)
    .values({
      kind: "download",
      userId: owner.userId,
      createdAt: sql`now() - interval '31 days'`,
    })
    .returning({ id: schema.cloudAccessEvents.id })
  await run(f.getFileDownload, owner, { id: file.id })
  expect(
    await db
      .select()
      .from(schema.cloudAccessEvents)
      .where(eq(schema.cloudAccessEvents.id, old[0].id))
  ).toHaveLength(0)
  expect(await mine("download")).toBe(before + 2)
})

test.skipIf(!url)("downloads are limited per member per hour", async () => {
  const usage = await import("@/lib/actions/files-usage")
  const { editor, member } = me
  const file = await put(editor, "limited.txt", "l")
  await db.insert(schema.cloudAccessEvents).values(
    Array.from({ length: usage.DOWNLOADS_PER_HOUR - 1 }, () => ({
      kind: "download" as const,
      userId: editor.userId,
    }))
  )
  await run(f.getFileDownload, editor, { id: file.id })
  await refused(run(f.getFileDownload, editor, { id: file.id }), "下載太頻繁")
  const other = await put(member, "unlimited.txt", "u")
  await run(f.getFileDownload, member, { id: other.id })
})

test.skipIf(!url)("a share link is limited per link per hour", async () => {
  const usage = await import("@/lib/actions/files-usage")
  const { owner } = me
  const tokenOf = async (name: string) => {
    const file = await put(owner, name, "x")
    const { url: link } = await run<{ url: string }>(s.createFileLink, owner, {
      id: file.id,
    })
    const [row] = await db
      .select({ id: schema.cloudLinks.id })
      .from(schema.cloudLinks)
      .where(eq(schema.cloudLinks.nodeId, file.id))
    return { token: link.split("/").at(-1)!, linkId: row.id }
  }
  const a = await tokenOf("busy.txt")
  const b = await tokenOf("quiet.txt")
  await db.insert(schema.cloudAccessEvents).values(
    Array.from({ length: usage.LINK_OPENS_PER_HOUR - 1 }, () => ({
      kind: "link_open" as const,
      linkId: a.linkId,
    }))
  )
  expect(await s.openLink(a.token)).not.toBeNull()
  await refused(s.openLink(a.token), "開太多次")
  expect(await s.openLink(b.token)).not.toBeNull()

  await db.insert(schema.cloudAccessEvents).values(
    Array.from({ length: usage.LINK_DOWNLOADS_PER_HOUR }, () => ({
      kind: "link_download" as const,
      linkId: b.linkId,
    }))
  )
  const again = await s.openLink(b.token, undefined, false)
  await refused(again!.download(), "下載太多次")
  // The route answers 429 only for a used up limit (see the route test).
  const limit = await again!.download().catch((e: unknown) => e)
  expect(limit).toBeInstanceOf(RateLimited)
  expect((limit as RateLimited).retryAfter).toBe(3600)
})

test.skipIf(!url)("without the file service, names stay readable", async () => {
  const file = await put(me.owner, "there.txt", "t")
  const real = process.env.FILES_URL
  const down = Bun.serve({
    port: 0,
    fetch: () => new Response("", { status: 503 }),
  })
  try {
    for (const address of [
      `http://127.0.0.1:${down.port}`,
      "http://127.0.0.1:1",
    ]) {
      process.env.FILES_URL = address
      expect(await names(me.owner)).toContain("there.txt")
      await refused(read(me.owner, file.id), "連不上")
      await refused(put(me.owner, "lost.txt", "l"), "連不上")
    }
    await run(f.deleteFile, me.owner, { id: file.id })
    await refused(run(f.purgeFile, me.owner, { id: file.id }), "連不上")
  } finally {
    process.env.FILES_URL = real
    down.stop(true)
  }
  // Nothing was half removed, and no failed upload keeps its space.
  await run(f.restoreFile, me.owner, { id: file.id })
  expect(await read(me.owner, file.id)).toBe("t")
})

test.skipIf(!url)("the total limit holds and warns admins once", async () => {
  const { owner, viewer } = me
  const usage = async () => {
    const { rows } = await db.execute<{ n: string }>(
      sql`select (select coalesce(sum(size), 0) from cloud.nodes) + (select coalesce(sum(size), 0) from cloud.uploads) as n`
    )
    return Number(rows[0].n)
  }
  const warnings = () =>
    db
      .select({ to: schema.mailOutbox.to, subject: schema.mailOutbox.subject })
      .from(schema.mailOutbox)
      .where(eq(schema.mailOutbox.kind, "cloud_space"))
  const total = (bytes: number) =>
    (process.env.FILES_TOTAL_TIB = String(bytes / 1024 ** 4))
  await refused(run(space.getCloudUsage, viewer), "管理員")
  await db
    .insert(schema.admins)
    .values({ userId: viewer.userId, app: "portal" })
  try {
    const before = await usage()
    total(before + 1000)
    await refused(put(owner, "over.bin", "x".repeat(1001)), "滿了")
    const one = () =>
      run(f.startFileUpload, owner, { name: "half.bin", size: 600 })
    const both = await Promise.allSettled([one(), one()])
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1)

    const { rows } = await db.execute<{ n: string }>(
      sql`select coalesce(sum(size), 0) as n from cloud.nodes`
    )
    const held = Number(rows[0].n)
    total(held * 2)
    await space.checkSpace()
    expect(await warnings()).toHaveLength(0)
    total(held * 1.4)
    await Promise.all([space.checkSpace(), space.checkSpace()])
    await space.checkSpace()
    const sent = await warnings()
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toContain(`viewer@${TAG}.test`)
    expect(sent[0].subject).toContain("71%")
    // Just under the line it stays quiet; well under, it is ready again.
    total(held / 0.68)
    await space.checkSpace()
    total(held * 1.4)
    await space.checkSpace()
    expect(await warnings()).toHaveLength(1)
    total(held * 2)
    await space.checkSpace()
    total(held * 1.4)
    await space.checkSpace()
    expect(await warnings()).toHaveLength(2)
    // At the line itself (issue 802): a hair under stays quiet, a hair over
    // sends exactly one, and checking again sends no more.
    total(held * 2)
    await space.checkSpace()
    total(held / 0.6999)
    await space.checkSpace()
    expect(await warnings()).toHaveLength(2)
    total(held / 0.7001)
    await Promise.all([space.checkSpace(), space.checkSpace()])
    await space.checkSpace()
    expect(await warnings()).toHaveLength(3)

    const seen = await run<{
      total: number
      stored: number
      members: { user_id: string; bytes: number }[]
    }>(space.getCloudUsage, viewer)
    expect(seen.stored).toBe(held)
    delete process.env.FILES_TOTAL_TIB
    const lab = await run<{ total: number; warn_at: number }>(
      space.getCloudUsage,
      viewer
    )
    expect(lab.total).toBe(1.5 * 1024 ** 4)
    expect(lab.warn_at).toBe(1.5 * 1024 ** 4 * 0.7)
    expect(seen.members.map((m) => m.user_id)).toContain(owner.userId)
    // A member sees their own space, the pending upload included.
    const mine = await run<{ stored: number; limit: number }>(
      f.getMyCloudUsage,
      owner
    )
    expect(mine.limit).toBe(50 * 1024 ** 3)
    expect(mine.stored).toBe(
      seen.members.find((m) => m.user_id === owner.userId)!.bytes + 600
    )
  } finally {
    delete process.env.FILES_TOTAL_TIB
    await db
      .delete(schema.admins)
      .where(
        and(
          eq(schema.admins.userId, viewer.userId),
          eq(schema.admins.app, "portal")
        )
      )
  }
})

test.skipIf(!url)(
  "found by name, the newest first, only what is theirs to see",
  async () => {
    const { owner, viewer, outsider } = me
    const find = async (actor: Actor, query = "") =>
      (
        await run<{
          entries: (Entry & { folder: string | null; owner: string })[]
        }>(f.findFiles, actor, { query })
      ).entries
    const top = await folder(owner, "Find 100%")
    const given = await folder(owner, "given", top.id)
    await put(owner, "find-secret.txt", "s", top.id)
    const inside = await put(owner, "FIND-me.txt", "m", given.id)
    await share(given.id, { user_id: viewer.userId, role: "viewer" })
    // Shared twice, found once.
    await share(inside.id, { user_id: viewer.userId, role: "viewer" })

    expect((await find(owner, "find")).map((e) => e.name)).toEqual([
      "FIND-me.txt",
      // A folder is as new as what was last put in it.
      "Find 100%",
      "find-secret.txt",
    ])
    // Not a pattern.
    expect((await find(owner, "0%")).map((e) => e.name)).toEqual(["Find 100%"])
    expect(await find(owner, "f_nd")).toEqual([])
    expect((await find(owner))[0]).toMatchObject({
      name: "FIND-me.txt",
      kind: "file",
      size: 1,
      folder: "given",
      owner: `${TAG} owner`,
    })
    expect((await find(viewer, "find")).map((e) => e.id)).toEqual([inside.id])
    expect(await find(outsider, "find")).toEqual([])

    await run(f.deleteFile, owner, { id: top.id })
    expect(await find(owner, "find")).toEqual([])
    expect(await find(viewer, "find")).toEqual([])
  }
)

test.skipIf(!url)(
  "a chat message takes a copy of a file its sender may read",
  async () => {
    const { owner, viewer, outsider } = me
    const chat = await import("@/lib/actions/chat")
    const at = await import("@/lib/actions/chat-attachments")
    const channel = await run<{ id: string }>(chat.createChannel, viewer, {
      kind: "private",
      name: `${TAG}-files`,
    })
    const attach = (actor: Actor, file_id: string) =>
      run<{ attachment_id: string; name: string; size: number }>(
        at.attachFileToChat,
        actor,
        { channel_id: channel.id, file_id }
      )
    const file = await put(owner, "for chat.txt", "copy me")
    await gone(attach(viewer, file.id))
    await share(file.id, { user_id: viewer.userId, role: "viewer" })
    const sent = await attach(viewer, file.id)
    expect(sent).toMatchObject({ name: "for chat.txt", size: 7 })
    // Reading the file is not enough: the channel is not theirs.
    await gone(attach(owner, file.id))
    await gone(attach(outsider, file.id))
    await refused(attach(viewer, (await folder(viewer, "dir")).id), "資料夾")

    await run(f.deleteFile, owner, { id: file.id })
    await run(f.purgeFile, owner, { id: file.id })
    expect(Buffer.from(inChat.get(sent.attachment_id)!).toString()).toBe(
      "copy me"
    )
    await db
      .delete(schema.chatChannels)
      .where(eq(schema.chatChannels.id, channel.id))
  }
)

test.skipIf(!url)(
  "upload, move, delete and restore each leave one event",
  async () => {
    const { owner, outsider } = me
    const events = async (nodeId: string) =>
      (
        await db
          .select()
          .from(schema.cloudEvents)
          .where(eq(schema.cloudEvents.nodeId, nodeId))
      )
        .sort((a, b) => a.at.getTime() - b.at.getTime())
        .map((e) => e.kind)
    const file = await put(owner, "events.txt", "log me")
    const [row] = await db
      .select()
      .from(schema.cloudNodes)
      .where(eq(schema.cloudNodes.id, file.id))
    const [up] = await db
      .select()
      .from(schema.cloudEvents)
      .where(eq(schema.cloudEvents.nodeId, file.id))
    expect(up).toMatchObject({
      kind: "upload",
      actorId: owner.userId,
      nodeName: "events.txt",
      spaceId: row.spaceId,
    })

    const dir = await folder(owner, "events dir")
    await run(f.moveFile, owner, { id: file.id, folder_id: dir.id })
    // Moving to where it already is changes nothing, so records nothing.
    await run(f.moveFile, owner, { id: file.id, folder_id: dir.id })
    await run(f.deleteFile, owner, { id: file.id })
    await run(f.restoreFile, owner, { id: file.id })
    expect(await events(file.id)).toEqual([
      "upload",
      "move",
      "delete",
      "restore",
    ])

    // A refused operation leaves no event.
    await gone(run(f.deleteFile, outsider, { id: file.id }))
    await gone(run(f.moveFile, outsider, { id: file.id, folder_id: null }))
    expect(await events(file.id)).toHaveLength(4)
  }
)

test.skipIf(!url)(
  "download, share, unshare and link open each leave one event",
  async () => {
    const { owner, viewer, outsider } = me
    const events = async (nodeId: string) =>
      (
        await db
          .select()
          .from(schema.cloudEvents)
          .where(eq(schema.cloudEvents.nodeId, nodeId))
      )
        .sort((a, b) => a.at.getTime() - b.at.getTime())
        .map((e) => [e.kind, e.actorId, e.detail])
    const file = await put(owner, "shared-events.txt", "log me")

    await run(f.getFileDownload, owner, { id: file.id })
    const { shares } = await run<Shares>(s.shareFile, owner, {
      id: file.id,
      user_id: viewer.userId,
      role: "viewer",
    })
    const shareId = shares[0].share_id
    await run(s.unshareFile, owner, { id: file.id, share_id: shareId })
    // Ending a share that is already gone records nothing.
    await run(s.unshareFile, owner, { id: file.id, share_id: shareId })
    // A group is named the same way when shared and when unshared, and by
    // its id only when Keycloak cannot say its name.
    const byGroup = async () => {
      const { shares } = await run<Shares>(s.shareFile, owner, {
        id: file.id,
        group: PROJECT.name,
        role: "viewer",
      })
      return shares[0].share_id
    }
    await run(s.unshareFile, owner, { id: file.id, share_id: await byGroup() })
    const unnamed = await byGroup()
    keycloakNow.down = true
    try {
      await run(s.unshareFile, owner, { id: file.id, share_id: unnamed })
    } finally {
      keycloakNow.down = false
    }
    const { url: link } = await run<{ url: string }>(s.createFileLink, owner, {
      id: file.id,
    })
    const token = link.split("/").at(-1)!
    // A page view of the link's details is not an event.
    const page = await s.openLink(token)
    expect(await events(file.id)).toHaveLength(9)
    await page!.download()
    const signedIn = await s.openLink(token, undefined, false, viewer.userId)
    await signedIn!.download()
    await run(s.removeFileLink, owner, { id: file.id })

    expect(await events(file.id)).toEqual([
      ["upload", owner.userId, null],
      ["download", owner.userId, null],
      ["share", owner.userId, viewer.userId],
      ["unshare", owner.userId, viewer.userId],
      ["share", owner.userId, `group:${PROJECT.name}`],
      ["unshare", owner.userId, `group:${PROJECT.name}`],
      ["share", owner.userId, `group:${PROJECT.name}`],
      ["unshare", owner.userId, `group:${PROJECT.id}`],
      ["share", owner.userId, "link"],
      ["link_open", null, null],
      ["link_open", viewer.userId, null],
      ["unshare", owner.userId, "link"],
    ])

    // A refused or ended link and a refused operation leave none.
    await gone(run(f.getFileDownload, outsider, { id: file.id }))
    await gone(
      run(s.shareFile, outsider, {
        id: file.id,
        user_id: viewer.userId,
        role: "viewer",
      })
    )
    expect(await s.openLink(token)).toBeNull()
    expect(await events(file.id)).toHaveLength(12)
  }
)

test.skipIf(!url)(
  "an export lists only the member's own untrashed files",
  async () => {
    const { outsider, robot } = me
    const exp = await import("@/lib/actions/files-export")
    type Exported = {
      files: { path: string; address: () => Promise<string> }[]
    }
    const docs = await folder(outsider, "exp-docs")
    const inner = await folder(outsider, "inner", docs.id)
    await put(outsider, "top.txt", "top")
    await put(outsider, "deep.txt", "deep", inner.id)
    const gone = await put(outsider, "gone.txt", "gone", docs.id)
    const dropped = await folder(outsider, "dropped")
    await put(outsider, "under.txt", "under", dropped.id)
    await run(f.deleteFile, outsider, { id: gone.id })
    await run(f.deleteFile, outsider, { id: dropped.id })
    await put(me.member, "theirs.txt", "theirs")

    const { files } = await run<Exported>(exp.exportMyFiles, outsider)
    expect(files.map((x) => x.path)).toEqual([
      "exp-docs/inner/deep.txt",
      "top.txt",
    ])
    const response = await fetch(await files[0].address())
    expect(await response.text()).toBe("deep")
    // Someone else's files never show, and a service or agent is refused.
    const theirs = (
      await run<Exported>(exp.exportMyFiles, me.member)
    ).files.map((x) => x.path)
    expect(theirs).toContain("theirs.txt")
    expect(theirs).not.toContain("top.txt")
    await refused(
      run(exp.exportMyFiles, { ...robot, agent: "account" as const })
    )
  }
)

test.skipIf(!url)(
  "a download spike warns admins once and re-arms",
  async () => {
    const usage = await import("@/lib/actions/files-usage")
    const { viewer } = me
    const mails = () =>
      db
        .select({ to: schema.mailOutbox.to })
        .from(schema.mailOutbox)
        .where(eq(schema.mailOutbox.kind, "cloud_volume"))
    const burst = (n: number) =>
      db
        .insert(schema.cloudAccessEvents)
        .values(Array.from({ length: n }, () => ({ kind: "download" })))
    await db.delete(schema.cloudAccessEvents)
    await db.delete(schema.cloudWarnings)
    await db
      .delete(schema.mailOutbox)
      .where(eq(schema.mailOutbox.kind, "cloud_volume"))
    await db
      .insert(schema.admins)
      .values({ userId: viewer.userId, app: "portal" })
      .onConflictDoNothing()
    try {
      await burst(150)
      await usage.recordAccess(db, {
        kind: "download",
        userId: me.owner.userId,
      })
      expect(await mails()).toHaveLength(0)
      await burst(60)
      await usage.recordAccess(db, {
        kind: "download",
        userId: me.owner.userId,
      })
      const sent = await mails()
      expect(sent).toHaveLength(1)
      expect(sent[0].to).toContain(`viewer@${TAG}.test`)
      // A second spike while raised sends nothing.
      await usage.recordAccess(db, {
        kind: "download",
        userId: me.owner.userId,
      })
      expect(await mails()).toHaveLength(1)
      // Back under the line: the warning clears, and the next spike warns again.
      await db.delete(schema.cloudAccessEvents)
      await usage.checkVolume()
      await burst(250)
      await usage.checkVolume()
      expect(await mails()).toHaveLength(2)
    } finally {
      await db
        .delete(schema.admins)
        .where(eq(schema.admins.userId, viewer.userId))
    }
  }
)

test.skipIf(!url)(
  "found by the words inside, only by whoever may open the file (issue 785)",
  async () => {
    const { owner, viewer, outsider } = me
    const { indexTexts } = await import("@/lib/actions/files-text")
    const { strToU8, zipSync } = await import("fflate")
    type Hit = Entry & {
      folder: string | null
      match: string | null
      excerpt: string | null
    }
    const find = async (actor: Actor, query: string) =>
      (await run<{ entries: Hit[] }>(f.findFiles, actor, { query })).entries
    const info = (actor: Actor, id: string) =>
      run<{ text: string | null }>(f.getFileInfo, actor, { id })

    const dir = await folder(owner, "words785")
    const note = await put(
      owner,
      "週報.txt",
      `${"前言 ".repeat(20)}本週完成量測，詞組藍鯨晨跑計畫在\n這裡，and violet\nharbor protocol too.`,
      dir.id
    )
    const deck = await run<Entry>(f.uploadFile, owner, {
      name: "deck.pptx",
      folder_id: dir.id,
      base64: Buffer.from(
        zipSync({
          "ppt/slides/slide1.xml": strToU8(
            "<a:p><a:r><a:t>藍鯨晨</a:t></a:r><a:r><a:t>跑計畫 Violet Harbor protocol</a:t></a:r></a:p>"
          ),
        })
      ).toString("base64"),
    })
    const blank = await put(owner, "blank.md", " \n ", dir.id)
    const photo = await put(owner, "藍鯨晨跑計畫.png", "png", dir.id)

    expect((await info(owner, note.id)).text).toBe("pending")
    expect((await info(owner, photo.id)).text).toBeNull()
    await indexTexts()
    expect((await info(owner, note.id)).text).toBe("indexed")
    expect((await info(owner, blank.id)).text).toBe("no_text")

    // Either phrase, in Chinese or English; the name hit first.
    const zh = await find(owner, "藍鯨晨跑計畫")
    expect(zh.map((e) => e.name)).toEqual([
      "藍鯨晨跑計畫.png",
      "deck.pptx",
      "週報.txt",
    ])
    expect(zh[0]).toMatchObject({ match: "name", excerpt: null })
    expect(zh[2]).toMatchObject({ match: "content", folder: "words785" })
    expect(zh[2].excerpt).toStartWith("…")
    expect(zh[2].excerpt).toContain("藍鯨晨跑計畫在這裡")
    expect(
      (await find(owner, '"violet harbor protocol"')).map((e) => e.name)
    ).toEqual(["deck.pptx", "週報.txt"])
    // Every term, in the name or the text.
    expect((await find(owner, "deck 藍鯨")).map((e) => e.name)).toEqual([
      "deck.pptx",
    ])
    expect(await find(owner, "藍鯨 nowhere")).toEqual([])

    // Nobody else, until it is shared with them; a link is not a share.
    await run(s.createFileLink, owner, { id: deck.id })
    expect(await find(viewer, "藍鯨晨跑計畫")).toEqual([])
    expect(await find(outsider, "violet")).toEqual([])
    await share(deck.id, { user_id: viewer.userId, role: "viewer" })
    expect((await find(viewer, "藍鯨晨跑計畫")).map((e) => e.id)).toEqual([
      deck.id,
    ])
    expect(await find(outsider, "藍鯨晨跑計畫")).toEqual([])

    // Deleted: out of the index and found by nobody; restored: read again.
    await run(f.deleteFile, owner, { id: deck.id })
    const indexed = async (id: string) =>
      (
        await db
          .select()
          .from(schema.cloudTexts)
          .where(eq(schema.cloudTexts.nodeId, id))
      ).length
    expect(await indexed(deck.id)).toBe(0)
    expect(await find(viewer, "藍鯨晨跑計畫")).toEqual([])
    expect((await find(owner, "violet")).map((e) => e.id)).toEqual([note.id])
    await run(f.restoreFile, owner, { id: deck.id })
    await indexTexts()
    expect(await indexed(deck.id)).toBe(1)
    // A folder in the trash takes what is in it out too.
    await run(f.deleteFile, owner, { id: dir.id })
    expect(await indexed(note.id)).toBe(0)
    expect(await find(owner, "violet")).toEqual([])
    await run(f.purgeFile, owner, { id: dir.id })
  }
)

test.skipIf(!url)(
  "a failed text read is tried again with backoff, up to 5 times (issue 796)",
  async () => {
    const { owner } = me
    const { indexTexts } = await import("@/lib/actions/files-text")
    const dir = await folder(owner, "retry796")
    // Not a zip, so reading it as a .docx fails.
    const bad = await put(owner, "broken.docx", "not a zip at all", dir.id)
    const row = async () =>
      (
        await db
          .select()
          .from(schema.cloudTexts)
          .where(eq(schema.cloudTexts.nodeId, bad.id))
      )[0]
    const due = () =>
      db.execute(
        sql`update cloud.texts set retry_at = now() - interval '1 second' where node_id = ${bad.id}`
      )
    // Minutes from the read to the next try, as stored.
    const wait = (r: { retryAt: Date | null; indexedAt: Date }) =>
      Math.round((r.retryAt!.getTime() - r.indexedAt.getTime()) / 60_000)

    await indexTexts()
    let r = await row()
    expect(r.state).toBe("failed")
    expect(r.attempts).toBe(1)
    expect(wait(r)).toBe(5)

    // Not due yet: left alone.
    await indexTexts()
    expect((await row()).attempts).toBe(1)

    // Due: tried again, each wait longer, 5 retries in all.
    for (const [n, minutes] of [
      [2, 20],
      [3, 80],
      [4, 320],
      [5, 1280],
    ]) {
      await due()
      await indexTexts()
      r = await row()
      expect(r.attempts).toBe(n)
      expect(wait(r)).toBe(minutes)
    }
    // The 5th retry fails too: given up, nothing left to wait for.
    await due()
    await indexTexts()
    r = await row()
    expect(r.attempts).toBe(6)
    expect(r.retryAt).toBeNull()
    await indexTexts()
    expect((await row()).attempts).toBe(6)

    // A failed or timeout row from before the count (attempts 0, no
    // retry_at) is due now, not skipped for good.
    for (const state of ["failed", "timeout"]) {
      await db.execute(
        sql`update cloud.texts set state = ${state}, attempts = 0, retry_at = null where node_id = ${bad.id}`
      )
      await indexTexts()
      r = await row()
      expect(r.state).toBe("failed")
      expect(r.attempts).toBe(1)
      expect(wait(r)).toBe(5)
    }

    // New bytes (a changed sha256) reset the count.
    await db.execute(
      sql`update cloud.nodes set sha256 = ${"0".repeat(64)} where id = ${bad.id}`
    )
    await indexTexts()
    r = await row()
    expect(r.sha256).toBe("0".repeat(64))
    expect(r.attempts).toBe(1)
    await run(f.deleteFile, owner, { id: dir.id })
    await run(f.purgeFile, owner, { id: dir.id })
  }
)

type Project = {
  folder_id: string
  name: string
  archived: boolean
  limit: number
  can_archive: boolean
}
const projectsOf = async (actor: Actor, archived = false) =>
  (await run<{ projects: Project[] }>(p.listProjects, actor, { archived }))
    .projects
const p = await import("@/lib/actions/files-projects")
const syncSpaces = (members: string[] | null, mayArchive = true) => {
  const userOf = new Map(KEYS.map((key) => [sub(key), me[key].userId]))
  const groups = members
    ? [
        {
          ...PROJECT,
          gitlabPath: null,
          members: [],
          unmailable: [],
          memberIds: members.map(sub),
        },
      ]
    : []
  return db.transaction((tx) =>
    p.syncProjectSpaces(tx, groups, userOf, mayArchive)
  )
}
const projectNodes = async () =>
  db
    .select({
      id: schema.cloudNodes.id,
      size: schema.cloudNodes.size,
      sha256: schema.cloudNodes.sha256,
      object: schema.cloudNodes.objectId,
    })
    .from(schema.cloudNodes)
    .innerJoin(
      schema.cloudSpaces,
      eq(schema.cloudSpaces.id, schema.cloudNodes.spaceId)
    )
    .where(eq(schema.cloudSpaces.groupId, PROJECT.id))
    .orderBy(schema.cloudNodes.id)

test.skipIf(!url)(
  "a project's folder: its group shares it, archiving makes it read only",
  async () => {
    const { owner, editor, member, outsider, viewer } = me
    keycloakNow.inProject = new Set([sub("owner"), sub("editor")])
    const made = await syncSpaces(["owner", "editor"])
    expect(made.result.created).toBe(1)
    const [project] = await projectsOf(owner)
    expect(project).toMatchObject({
      name: PROJECT.label,
      archived: false,
      limit: 50 * 1024 ** 3,
      can_archive: false,
    })
    const top = project.folder_id

    // Two members see and write the same folder.
    const ownUse = async () =>
      (await run<{ stored: number }>(f.getMyCloudUsage, editor)).stored
    const used = await ownUse()
    const a = await put(owner, "a.txt", "from owner", top)
    const b = await put(editor, "b.txt", "from editor", top)
    expect(await names(editor, top)).toEqual(["a.txt", "b.txt"])
    expect(await read(owner, b.id)).toBe("from editor")
    expect((await list(owner, top)).project).toMatchObject({
      folder_id: top,
      archived: false,
    })
    // It is the project's, not theirs: no rename of its top, no link out,
    // and it does not count against their own space.
    await refused(run(f.renameFile, owner, { id: top, name: "x" }), "專案")
    await refused(run(f.deleteFile, owner, { id: top }), "專案")
    await refused(run(s.createFileLink, owner, { id: a.id }), "擁有者")
    expect(await ownUse()).toBe(used)
    // Others see nothing; members find it by name.
    await gone(list(outsider, top))
    expect(await projectsOf(outsider)).toEqual([])
    const found = await run<{ entries: { name: string; owner: string }[] }>(
      f.findFiles,
      editor,
      { query: "b.txt" }
    )
    expect(found.entries).toEqual([
      expect.objectContaining({ name: "b.txt", owner: PROJECT.label }),
    ])
    // Out of the group, out of the folder.
    keycloakNow.inProject.delete(sub("editor"))
    await gone(list(editor, top))
    await gone(put(editor, "c.txt", "x", top))
    keycloakNow.inProject.add(sub("editor"))

    // Only its owner or a portal admin archives it.
    await refused(run(p.archiveProject, owner, { id: top }), "負責人")
    await refused(run(p.archiveProject, outsider, { id: top }), "找不到")
    await refused(
      run(p.updateProject, owner, { id: top, owner_id: owner.userId })
    )
    await db
      .insert(schema.admins)
      .values({ userId: viewer.userId, app: "portal" })
    await run(p.updateProject, viewer, { id: top, owner_id: owner.userId })
    expect((await list(owner, top)).project?.can_archive).toBe(true)
    const before = await projectNodes()
    await run(p.archiveProject, owner, { id: top })

    // Read only for the people in it then, out of their everyday list.
    expect(await read(editor, b.id)).toBe("from editor")
    await refused(put(editor, "c.txt", "x", top), "封存")
    await refused(run(f.deleteFile, editor, { id: a.id }), "封存")
    await refused(run(f.renameFile, owner, { id: a.id, name: "z.txt" }), "封存")
    await refused(folder(owner, "new", top), "封存")
    expect(await projectsOf(owner)).toEqual([])
    expect((await projectsOf(editor, true)).map((x) => x.folder_id)).toEqual([
      top,
    ])
    expect((await list(editor, top)).role).toBe("viewer")
    // Someone joining the group later does not get in, sync or not.
    keycloakNow.inProject.add(sub("member"))
    const held = await syncSpaces(["owner", "editor", "member"])
    expect(held.held.has(PROJECT.id)).toBe(true)
    await gone(list(member, top))
    expect(await projectNodes()).toEqual(before)

    // Unarchive puts it back for the group as it is now.
    await run(p.unarchiveProject, owner, { id: top })
    expect((await list(member, top)).role).toBe("editor")
    keycloakNow.inProject.delete(sub("member"))
    await syncSpaces(["owner", "editor"])

    // The group leaving Keycloak archives the folder, deleting nothing; its
    // people still read it, and the group coming back brings it back.
    const kept = await projectNodes()
    keycloakNow.gone = true
    expect((await syncSpaces(null)).result.archived).toBeGreaterThanOrEqual(1)
    expect(await projectNodes()).toEqual(kept)
    expect(await read(editor, b.id)).toBe("from editor")
    await refused(put(owner, "c.txt", "x", top), "封存")
    await refused(run(p.unarchiveProject, owner, { id: top }), "群組")
    keycloakNow.gone = false
    expect((await syncSpaces(["owner", "editor"])).result.restored).toBe(1)
    await put(editor, "c.txt", "again", top)

    // Its own limit, which an admin sets.
    await run(p.updateProject, viewer, { id: top, limit_gb: 1 })
    await db
      .update(schema.cloudSpaces)
      .set({ quotaBytes: 40 })
      .where(eq(schema.cloudSpaces.groupId, PROJECT.id))
    await refused(
      put(owner, "d.txt", "more than the ten bytes left", top),
      "空間"
    )
    keycloakNow.inProject = new Set()
  }
)
