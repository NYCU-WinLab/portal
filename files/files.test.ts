import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { type ChildProcess, spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises"
import { createServer, type Server } from "node:http"
import { type AddressInfo, connect } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { SignJWT } from "jose"

import { refuseRoot } from "./identity"
import { parseRange } from "./server"
import { DirectoryStorage } from "./storage"
import { parseKeys, readTicket, signTicket, type Ticket } from "./ticket"

// The real service in its own Node process, as in production, on a temp
// directory, with a stand-in for Portal that takes receipts.

const OLD = `old:${randomBytes(32).toString("base64")}`
const NEW = `new:${randomBytes(32).toString("base64")}`
const keys = parseKeys(`${NEW},${OLD}`)
const PAGE = "https://portal.test"

let root: string
let hop: string
let bundle: string
let portal: Server
let service: ChildProcess | undefined
let base: string
let port: number
let logs = ""
/** What the stand-in Portal says: a state, or an HTTP status to fail with. */
let answer: string | number = "stored"
const received: { id: string; size: number; sha256: string }[] = []

/** What files/hop-check.sh writes when the path is as recorded. */
const passedHop = (secondsAgo = 0) =>
  `ok ${Math.floor(Date.now() / 1000) - secondsAgo} 10.0.0.1,10.0.1.1\n`

const newId = () => randomBytes(16).toString("hex")
const sha = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex")
const ticket = (t: Ticket, ttl?: number) => signTicket(keys, t, ttl)

/** How long a check may go unanswered before open transfers are cut. */
const CUT_MS = 2500

async function until(what: () => boolean | Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`Timed out. Service log:\n${logs}`)
    await Bun.sleep(20)
  }
}

async function start(status = 200) {
  const started = spawn("node", [bundle], {
    env: {
      NODE_ENV: "production",
      PATH: process.env.PATH,
      PORT: String(port),
      FILES_ROOT: root,
      FILES_KEYS: `${NEW},${OLD}`,
      FILES_TOTAL_TIB: String(50e6 / 1024 ** 4),
      FILES_STORAGE_ENCRYPTION: "volume",
      FILES_HOP_FILE: hop,
      FILES_CHECK_MS: "300",
      FILES_CUT_MS: String(CUT_MS),
      FILES_URL: base,
      FILES_PORTAL_ORIGIN: PAGE,
      FILES_RECEIPTS_URL: `http://127.0.0.1:${(portal.address() as AddressInfo).port}/receipts`,
    },
  })
  service = started
  started.stdout!.on("data", (d) => (logs += d))
  started.stderr!.on("data", (d) => (logs += d))
  await until(() =>
    fetch(`${base}/healthz`).then(
      (r) => r.status === status,
      () => false
    )
  )
}

async function kill(signal: NodeJS.Signals = "SIGKILL") {
  const running = service!
  const gone = once(running, "exit")
  running.kill(signal)
  await gone
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "files-test-"))
  hop = join(await mkdtemp(join(tmpdir(), "files-hop-")), "state")
  await writeFile(hop, passedHop())
  const out = await mkdtemp(join(tmpdir(), "files-bundle-"))
  bundle = join(out, "files.mjs")
  const built = Bun.spawnSync([
    "bun",
    "build",
    join(import.meta.dir, "main.ts"),
    "--target",
    "node",
    "--outfile",
    bundle,
  ])
  if (!built.success) throw new Error(built.stderr.toString())
  const init = Bun.spawnSync(["node", bundle, "init"], {
    env: { PATH: process.env.PATH, FILES_ROOT: root },
  })
  if (!init.success) throw new Error(init.stderr.toString())
  portal = createServer(async (req, res) => {
    const receipt = await readTicket(
      keys,
      req.headers.authorization?.slice(7),
      "receipt"
    )
    if (!receipt) return void res.writeHead(401).end()
    if (typeof answer === "number") return void res.writeHead(answer).end()
    received.push(receipt)
    res.end(JSON.stringify({ state: answer }))
  }).listen(0, "127.0.0.1")
  await once(portal, "listening")
  const probe = createServer().listen(0, "127.0.0.1")
  await once(probe, "listening")
  port = (probe.address() as AddressInfo).port
  probe.close()
  base = `http://127.0.0.1:${port}`
  await start()
})

afterAll(async () => {
  service?.kill("SIGKILL")
  portal?.close()
  if (root) await rm(root, { recursive: true, force: true })
})

const tus = { "tus-resumable": "1.0.0" }
const auth = (token: string) => ({ authorization: `Bearer ${token}` })

async function create(id: string, size: number, token?: string) {
  return fetch(`${base}/uploads`, {
    method: "POST",
    headers: {
      ...tus,
      ...auth(token ?? (await ticket({ op: "upload", id, size }))),
      "upload-length": String(size),
    },
  })
}

async function patch(
  id: string,
  size: number,
  offset: number,
  body: Uint8Array
) {
  return fetch(`${base}/uploads/${id}`, {
    method: "PATCH",
    headers: {
      ...tus,
      ...auth(await ticket({ op: "upload", id, size })),
      "upload-offset": String(offset),
      "content-type": "application/offset+octet-stream",
    },
    body: body as Uint8Array<ArrayBuffer>,
  })
}

async function offsetOf(id: string, size: number) {
  const r = await fetch(`${base}/uploads/${id}`, {
    method: "HEAD",
    headers: { ...tus, ...auth(await ticket({ op: "upload", id, size })) },
  })
  return r.ok ? Number(r.headers.get("upload-offset")) : r.status
}

async function fetchObject(id: string, init?: RequestInit, name = "a.txt") {
  const t = await ticket({ op: "download", id, name })
  return fetch(`${base}/objects/${id}?ticket=${t}`, init)
}

/** Sends part of a PATCH over a raw socket and leaves it open. */
async function sendPart(
  id: string,
  size: number,
  offset: number,
  part: Uint8Array
) {
  const socket = connect(port, "127.0.0.1")
  socket.on("error", () => {})
  const token = await ticket({ op: "upload", id, size })
  socket.write(
    `PATCH /uploads/${id} HTTP/1.1\r\nHost: x\r\nTus-Resumable: 1.0.0\r\nAuthorization: Bearer ${token}\r\nUpload-Offset: ${offset}\r\nContent-Type: application/offset+octet-stream\r\nContent-Length: ${size - offset}\r\n\r\n`
  )
  socket.write(part)
  const file = join(root, "incoming", id)
  await until(async () => (await Bun.file(file).size) >= offset + part.length)
  return socket
}

const receiptOf = (id: string) => received.find((r) => r.id === id)

async function store(data: Uint8Array) {
  const id = newId()
  expect((await create(id, data.length)).status).toBe(201)
  expect((await patch(id, data.length, 0, data)).status).toBe(204)
  return id
}

describe("tickets", () => {
  test("no key, a short key and a repeated kid are refused", () => {
    for (const bad of [undefined, "", "a:c2hvcnQ=", "nokid", `${OLD},${OLD}`])
      expect(() => parseKeys(bad)).toThrow()
  })

  test("a ticket works for its own operation only", async () => {
    const id = newId()
    const t = await ticket({ op: "download", id, name: "x" })
    expect(await readTicket(keys, t, "download")).toMatchObject({ id })
    for (const op of ["upload", "delete", "receipt", "manifest"] as const)
      expect(await readTicket(keys, t, op)).toBeNull()
  })

  test("expired, unsigned, foreign and unbounded tickets are refused", async () => {
    const id = newId()
    const claims = { op: "delete", id }
    const b64 = (v: unknown) =>
      Buffer.from(JSON.stringify(v)).toString("base64url")
    const exp = Math.floor(Date.now() / 1000) + 60
    const stranger = parseKeys(`new:${randomBytes(32).toString("base64")}`)
    const endless = await new SignJWT(claims)
      .setProtectedHeader({ alg: "HS256", kid: "new" })
      .setAudience("files")
      .sign(keys[0].secret)
    for (const bad of [
      await ticket({ op: "delete", id }, -1),
      `${b64({ alg: "none", kid: "new" })}.${b64({ ...claims, aud: "files", iat: 1, exp })}.`,
      await signTicket(stranger, { op: "delete", id }),
      endless,
      await ticket({ op: "delete", id: "../../etc/passwd" }),
      "",
      null,
    ])
      expect(await readTicket(keys, bad, "delete")).toBeNull()
  })

  test("the old key works during a rotation and not after it", async () => {
    const id = newId()
    const t = await signTicket(parseKeys(OLD), { op: "delete", id })
    expect(await readTicket(keys, t, "delete")).not.toBeNull()
    expect(await readTicket(parseKeys(NEW), t, "delete")).toBeNull()
  })
})

describe("ids", () => {
  test("an escaped id reaches nothing", async () => {
    const secret = join(root, "secret")
    await writeFile(secret, "keep")
    const id = newId()
    const t = await ticket({ op: "delete", id })
    const u = await ticket({ op: "upload", id, size: 1 })
    for (const bad of [
      "%2e%2e%2fsecret",
      "..%2Fsecret",
      "..%5csecret",
      "%252e%252e%252fsecret",
      `${id}%00`,
      `${id}%2f..%2f..%2fsecret`,
      `${id}/../../secret`,
      id.toUpperCase().replace(/^./, "A"),
      `${id}0`,
    ])
      for (const [method, kind, token] of [
        ["GET", "objects", t],
        ["DELETE", "objects", t],
        ["HEAD", "uploads", u],
        ["PATCH", "uploads", u],
      ]) {
        // Raw, so nothing tidies the path before it is sent.
        const socket = connect(port, "127.0.0.1")
        socket.write(
          `${method} /${kind}/${bad} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nTus-Resumable: 1.0.0\r\nAuthorization: Bearer ${token}\r\nContent-Length: 0\r\n\r\n`
        )
        let text = ""
        socket.on("data", (d) => (text += d))
        await once(socket, "close")
        expect(text.slice(9, 12)).toBe("404")
      }
    expect(await readFile(secret, "utf8")).toBe("keep")
    await rm(secret)
  })

  test("storage refuses a bad id by itself", async () => {
    const storage = new DirectoryStorage(root)
    expect(storage.remove("../secret")).rejects.toThrow("bad object id")
  })
})

describe("upload", () => {
  test("a file arrives whole, with a receipt", async () => {
    const data = randomBytes(300_000)
    const id = await store(data)
    await until(() => !!receiptOf(id))
    expect(receiptOf(id)).toMatchObject({
      size: data.length,
      sha256: sha(data),
    })
    const back = new Uint8Array(await (await fetchObject(id)).arrayBuffer())
    expect(sha(back)).toBe(sha(data))
    expect(await readdir(join(root, "incoming"))).not.toContain(id)
  })

  test("an empty file and a single request work", async () => {
    const empty = newId()
    expect((await create(empty, 0)).status).toBe(201)
    await until(() => receiptOf(empty)?.sha256 === sha(new Uint8Array()))
    const id = newId()
    const one = await fetch(`${base}/uploads`, {
      method: "POST",
      headers: {
        ...tus,
        ...auth(await ticket({ op: "upload", id, size: 5 })),
        "upload-length": "5",
        "content-type": "application/offset+octet-stream",
      },
      body: "hello",
    })
    expect(one.status).toBe(201)
    await until(() => receiptOf(id)?.sha256 === sha(Buffer.from("hello")))
  })

  test("wrong size, another upload's ticket and a replay are refused", async () => {
    const id = newId()
    const small = await ticket({ op: "upload", id, size: 10 })
    expect((await create(id, 11, small)).status).toBe(400)
    expect((await create(id, 10, small)).status).toBe(201)
    expect((await create(id, 10, small)).status).toBe(409)
    const other = await ticket({ op: "upload", id: newId(), size: 10 })
    const r = await fetch(`${base}/uploads/${id}`, {
      method: "HEAD",
      headers: { ...tus, ...auth(other) },
    })
    expect(r.status).toBe(401)
    expect((await patch(id, 10, 5, Buffer.from("x"))).status).toBe(409)
    const over = await patch(id, 10, 0, randomBytes(50)).catch(() => null)
    expect(over?.status ?? 413).toBeGreaterThanOrEqual(400)
    expect(receiptOf(id)).toBeUndefined()
  })

  test("the total is never passed, and a delete gives space back", async () => {
    // The service holds at most 50 MB here.
    const big = newId()
    expect((await create(big, 45_000_000)).status).toBe(201)
    const more = newId()
    expect((await create(more, 10_000_000)).status).toBe(507)
    await kill()
    await start()
    expect((await create(more, 10_000_000)).status).toBe(507)
    for (let i = 0; i < 2; i += 1)
      await fetch(`${base}/objects/${big}`, {
        method: "DELETE",
        headers: auth(await ticket({ op: "delete", id: big })),
      })
    expect((await create(more, 10_000_000)).status).toBe(201)
    // Deleted twice, given back once.
    expect((await create(newId(), 45_000_000)).status).toBe(507)
    await fetch(`${base}/objects/${more}`, {
      method: "DELETE",
      headers: auth(await ticket({ op: "delete", id: more })),
    })
  })

  test("a finished file cannot be written again", async () => {
    const data = randomBytes(1000)
    const id = await store(data)
    expect((await create(id, 1000)).status).toBe(409)
    expect((await patch(id, 1000, 0, randomBytes(1000))).status).toBe(409)
    expect(await offsetOf(id, 1000)).toBe(1000)
    const back = new Uint8Array(await (await fetchObject(id)).arrayBuffer())
    expect(sha(back)).toBe(sha(data))
  })

  test("the method override header is refused", async () => {
    const id = await store(randomBytes(10))
    const r = await fetch(`${base}/uploads/${id}`, {
      method: "PATCH",
      headers: {
        ...tus,
        ...auth(await ticket({ op: "upload", id, size: 10 })),
        "x-http-method-override": "DELETE",
      },
    })
    expect(r.status).toBe(400)
    expect(await offsetOf(id, 10)).toBe(10)
  })

  test("a cut connection continues from where it stopped", async () => {
    const data = randomBytes(2_000_000)
    const id = newId()
    await create(id, data.length)
    const socket = await sendPart(id, data.length, 0, data.subarray(0, 700_000))
    socket.destroy()
    let offset = 0
    await until(
      async () => (offset = await offsetOf(id, data.length)) >= 700_000
    )
    expect(
      (await patch(id, data.length, offset, data.subarray(offset))).status
    ).toBe(204)
    await until(() => receiptOf(id)?.sha256 === sha(data))
  })

  test("kill -9 in the middle of an upload loses nothing that counts", async () => {
    const data = randomBytes(3_000_000)
    const id = newId()
    await create(id, data.length)
    expect(
      (await patch(id, data.length, 0, data.subarray(0, 1_000_000))).status
    ).toBe(204)
    await sendPart(
      id,
      data.length,
      1_000_000,
      data.subarray(1_000_000, 1_500_000)
    )
    await kill()
    await start()
    const offset = await offsetOf(id, data.length)
    expect(offset).toBe(1_000_000)
    expect(
      (await patch(id, data.length, offset, data.subarray(offset))).status
    ).toBe(204)
    await until(() => receiptOf(id)?.sha256 === sha(data))
  })
})

describe("receipts", () => {
  test("one is kept while Portal is down, across a restart", async () => {
    answer = 502
    const data = randomBytes(5000)
    const id = await store(data)
    await until(async () =>
      (await readdir(join(root, "receipts"))).includes(`${id}.json`)
    )
    await kill("SIGTERM")
    answer = 404
    await start()
    await Bun.sleep(200)
    // A 404 is not Portal saying the file is unwanted.
    expect((await fetchObject(id)).status).toBe(200)
    answer = "stored"
    await until(() => !!receiptOf(id))
    await until(
      async () => (await readdir(join(root, "receipts"))).length === 0
    )
  }, 15_000)

  test("a stop between the receipt and the rename is repaired", async () => {
    const data = randomBytes(4000)
    const id = await store(data)
    await until(() => !!receiptOf(id))
    await kill()
    received.length = 0
    await mkdir(join(root, "incoming"), { recursive: true })
    await rename(
      join(root, "objects", id.slice(0, 2), id),
      join(root, "incoming", id)
    )
    await writeFile(
      join(root, "receipts", `${id}.json`),
      JSON.stringify({ id, size: data.length, sha256: sha(data) })
    )
    await start()
    await until(() => receiptOf(id)?.sha256 === sha(data))
    expect((await fetchObject(id)).status).toBe(200)
  })

  test("a file Portal no longer wants is removed", async () => {
    answer = "gone"
    const id = await store(randomBytes(100))
    await until(async () => (await fetchObject(id)).status === 404)
    answer = "stored"
  })
})

describe("storage that goes away", () => {
  const health = () => fetch(`${base}/healthz`).then((r) => r.status)
  const away = () => until(async () => (await health()) === 503)
  const back = () => until(async () => (await health()) === 200)

  test("unmounted: nothing is read, written or called deleted", async () => {
    const data = randomBytes(1000)
    const id = await store(data)
    // The mount is gone, and the empty directory under it shows.
    await rename(root, `${root}-real`)
    await mkdir(root)
    const remove = async () =>
      fetch(`${base}/objects/${id}`, {
        method: "DELETE",
        headers: auth(await ticket({ op: "delete", id })),
      })
    // Before a check notices, and after.
    expect((await remove()).status).toBe(503)
    await away()
    expect((await remove()).status).toBe(503)
    const refused = await create(newId(), 10)
    expect(refused.status).toBe(503)
    expect(refused.headers.get("retry-after")).toBe("5")

    // A start without it waits for it.
    await kill()
    await start(503)
    expect(await readdir(root)).toEqual([])
    await rmdir(root)
    await rename(`${root}-real`, root)
    await back()
    const got = await (await fetchObject(id)).arrayBuffer()
    expect(sha(new Uint8Array(got))).toBe(sha(data))
  })

  test("a short stall keeps an open upload going", async () => {
    const data = randomBytes(200_000)
    const id = newId()
    await create(id, data.length)
    const socket = await sendPart(id, data.length, 0, data.subarray(0, 100_000))
    let reply = ""
    socket.on("data", (d) => (reply += d))
    const mark = join(root, ".portal-files")
    await rename(mark, `${mark}-real`)
    Bun.spawnSync(["mkfifo", mark])
    await away()
    expect((await create(newId(), 10)).status).toBe(503)
    await Bun.sleep(500)

    // The storage answers again before the cut limit.
    await writeFile(mark, "")
    await rm(mark)
    await rename(`${mark}-real`, mark)
    await back()
    expect(socket.closed).toBe(false)
    socket.write(data.subarray(100_000))
    await until(() => reply.startsWith("HTTP/1.1 204"))
    socket.destroy()
    await until(() => !!receiptOf(id))
    expect(receiptOf(id)!.sha256).toBe(sha(data))
  })

  test("not answering: calls end, and an upload goes on after", async () => {
    const data = randomBytes(200_000)
    const id = newId()
    await create(id, data.length)
    const socket = await sendPart(id, data.length, 0, data.subarray(0, 100_000))
    const cut = once(socket, "close")
    // Opening a pipe nobody writes to waits for ever, like a dead server.
    const mark = join(root, ".portal-files")
    await rename(mark, `${mark}-real`)
    Bun.spawnSync(["mkfifo", mark])
    await away()
    // A short stall only holds new requests back.
    expect(socket.closed).toBe(false)
    await cut
    expect(logs).toContain("storage_cut")
    // However many ask meanwhile, each hears at once.
    const asked = performance.now()
    for (let i = 0; i < 50; i += 1) expect(await health()).toBe(503)
    expect(performance.now() - asked).toBeLessThan(2000)

    await writeFile(mark, "")
    await rm(mark)
    await rename(`${mark}-real`, mark)
    await back()
    expect(await offsetOf(id, data.length)).toBe(100_000)
    const rest = await patch(id, data.length, 100_000, data.subarray(100_000))
    expect(rest.status).toBe(204)
    await until(() => !!receiptOf(id))
    expect(receiptOf(id)!.sha256).toBe(sha(data))
  })
})

describe("download", () => {
  test("headers keep the browser from running it", async () => {
    const id = await store(Buffer.from("<script>alert(1)</script>"))
    const r = await fetchObject(id, {}, '論文 "v2"\r\nX: y.html')
    expect(r.headers.get("content-type")).toBe("application/octet-stream")
    expect(r.headers.get("x-content-type-options")).toBe("nosniff")
    expect(r.headers.get("content-security-policy")).toContain("sandbox")
    expect(r.headers.get("x")).toBeNull()
    const d = r.headers.get("content-disposition")!
    expect(d).toStartWith("attachment;")
    expect(d).toContain(`filename*=UTF-8''${encodeURIComponent("論文")}`)
  })

  test("ranges", async () => {
    const data = randomBytes(1000)
    const id = await store(data)
    const part = await fetchObject(id, { headers: { range: "bytes=10-19" } })
    expect(part.status).toBe(206)
    expect(part.headers.get("content-range")).toBe("bytes 10-19/1000")
    expect(Buffer.from(await part.arrayBuffer())).toEqual(data.subarray(10, 20))
    expect(
      (await fetchObject(id, { headers: { range: "bytes=1000-" } })).status
    ).toBe(416)
    expect(parseRange("bytes=-5", 10)).toEqual({ start: 5, end: 9 })
    expect(parseRange("bytes=0-1,3-4", 10)).toBeNull()
    expect(parseRange("bytes=0-", 0)).toBe("bad")
  })

  test("a ticket for another object, or none, is refused", async () => {
    const id = await store(randomBytes(10))
    const t = await ticket({ op: "download", id: newId(), name: "x" })
    expect((await fetch(`${base}/objects/${id}?ticket=${t}`)).status).toBe(401)
    expect((await fetch(`${base}/objects/${id}`)).status).toBe(401)
  })

  test("delete needs its own ticket and can be repeated", async () => {
    const id = await store(randomBytes(10))
    const wrong = await ticket({ op: "download", id, name: "x" })
    const right = await ticket({ op: "delete", id })
    const del = (t: string) =>
      fetch(`${base}/objects/${id}`, { method: "DELETE", headers: auth(t) })
    expect((await del(wrong)).status).toBe(401)
    expect((await del(right)).status).toBe(204)
    expect((await del(right)).status).toBe(204)
    expect((await fetchObject(id)).status).toBe(404)
  })
})

describe("manifest", () => {
  const put = async (text: string, said = text, t?: string) =>
    fetch(`${base}/manifest`, {
      method: "PUT",
      headers: auth(
        t ??
          (await ticket({
            op: "manifest",
            id: newId(),
            size: Buffer.byteLength(said),
            sha256: sha(Buffer.from(said)),
          }))
      ),
      body: text,
    }).then((r) => r.status)
  const kept = async () => (await readdir(join(root, "manifests"))).sort()

  test("one a day, the newest 30, and only what the ticket says", async () => {
    const today = `${new Date().toISOString().slice(0, 10)}.jsonl`
    expect(await put("first\n")).toBe(204)
    expect(await put("路徑\n")).toBe(204)
    expect(await kept()).toEqual([today])
    for (let i = 0; i < 31; i += 1) {
      const day = new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)
      await writeFile(join(root, "manifests", `${day}.jsonl`), "")
    }
    expect(await put("路徑\n")).toBe(204)
    const left = await kept()
    expect(left).toHaveLength(30)
    expect(left[0]).toBe("2020-01-03.jsonl")
    expect(left.at(-1)).toBe(today)

    expect(await put("other!\n", "first!\n")).toBe(400)
    const remove = await ticket({ op: "delete", id: newId() })
    expect(await put("x", "x", remove)).toBe(401)
    expect(await readFile(join(root, "manifests", today), "utf8")).toBe(
      "路徑\n"
    )
  })
})

describe("browser", () => {
  test("only the portal's page may call", async () => {
    const ask = (origin: string) =>
      fetch(`${base}/uploads`, {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization",
        },
      })
    const ours = await ask(PAGE)
    expect(ours.headers.get("access-control-allow-origin")).toBe(PAGE)
    expect(
      ours.headers.get("access-control-allow-headers")?.toLowerCase()
    ).toContain("authorization")
    const theirs = await ask("https://evil.test")
    expect(theirs.headers.get("access-control-allow-origin")).not.toBe(
      "https://evil.test"
    )
    expect(theirs.headers.get("access-control-allow-origin")).not.toBe("*")
    const refused = await fetch(`${base}/uploads`, {
      method: "POST",
      headers: { origin: PAGE },
    })
    expect(refused.status).toBe(401)
    expect(refused.headers.get("access-control-allow-origin")).toBe(PAGE)
  })

  test("no ticket reached the log", () => {
    expect(logs).not.toContain("eyJ")
  })
})

describe("path to the storage", () => {
  const health = () => fetch(`${base}/healthz`).then((r) => r.status)

  for (const [name, text] of [
    ["failed", "fail 1700000000 hop 2 is 140.113.1.1, not private\n"],
    ["old", passedHop(27 * 3600)],
    ["empty", ""],
  ] as const)
    test(`a ${name} host check stops the service until a fresh pass`, async () => {
      await writeFile(hop, text)
      await until(async () => (await health()) === 503)
      expect(logs).toContain("hop check")
      await writeFile(hop, passedHop())
      await until(async () => (await health()) === 200)
    })

  test("a start with no check result waits for one", async () => {
    await rm(hop)
    await kill()
    await start(503)
    await writeFile(hop, passedHop())
    await until(async () => (await health()) === 200)
  })
})

describe("storage encryption statement", () => {
  const run = (extra: Record<string, string>) =>
    Bun.spawnSync(["node", bundle], {
      env: {
        NODE_ENV: "production",
        PATH: process.env.PATH,
        PORT: "0",
        FILES_ROOT: root,
        FILES_KEYS: `${NEW},${OLD}`,
        FILES_TOTAL_TIB: "1",
        FILES_URL: "http://127.0.0.1:1",
        FILES_PORTAL_ORIGIN: PAGE,
        FILES_RECEIPTS_URL: "http://127.0.0.1:1/receipts",
        FILES_HOP_FILE: "none",
        ...extra,
      },
      timeout: 1500,
    })

  for (const [name, env] of [
    ["unset", {}],
    ["empty", { FILES_STORAGE_ENCRYPTION: "" }],
    ["unknown", { FILES_STORAGE_ENCRYPTION: "yes" }],
  ] as const)
    test(`refuses to start when ${name}`, () => {
      const result = run(env)
      expect(result.exitCode).toBe(1)
      expect(result.stderr.toString()).toContain("FILES_STORAGE_ENCRYPTION")
    })

  test("refuses to start without FILES_HOP_FILE", () => {
    const result = run({
      FILES_STORAGE_ENCRYPTION: "volume",
      FILES_HOP_FILE: "",
    })
    expect(result.exitCode).toBe(1)
    expect(result.stderr.toString()).toContain("FILES_HOP_FILE")
  })

  for (const value of ["volume", "none-accepted"])
    test(`starts with ${value} and logs it`, async () => {
      const child: ChildProcess = spawn("node", [bundle], {
        env: {
          NODE_ENV: "production",
          PATH: process.env.PATH,
          PORT: "0",
          FILES_ROOT: root,
          FILES_KEYS: `${NEW},${OLD}`,
          FILES_TOTAL_TIB: "1",
          FILES_STORAGE_ENCRYPTION: value,
          FILES_HOP_FILE: "none",
          FILES_URL: "http://127.0.0.1:1",
          FILES_PORTAL_ORIGIN: PAGE,
          FILES_RECEIPTS_URL: "http://127.0.0.1:1/receipts",
        },
      })
      let out = ""
      child.stdout!.on("data", (d) => (out += d))
      try {
        await until(() => out.includes("listening"))
        expect(out).toContain(`"value":"${value}"`)
      } finally {
        child.kill("SIGKILL")
        await once(child, "exit")
      }
    })
})

describe("identity", () => {
  test("refuses uid 0 and takes any other", () => {
    expect(() => refuseRoot(0)).toThrow("must not run as root")
    expect(() => refuseRoot(1030)).not.toThrow()
    expect(() => refuseRoot(undefined)).not.toThrow()
  })
})
