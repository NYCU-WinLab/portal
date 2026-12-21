import { expect, test } from "bun:test"
import { once } from "node:events"
import { createServer } from "node:http"
import { connect } from "node:net"
import type { AddressInfo } from "node:net"

import { createDav, parsePath } from "./dav"
import { MemoryDrive } from "./dav-memory"

// The WebDAV protocol alone, over a drive in memory, with the requests
// Finder and Windows Explorer were seen to send (issue 720).

async function serve() {
  const drive = new MemoryDrive({ ann: "pw" })
  const dav = createDav({ backend: drive, log: () => {} })
  const server = createServer((req, res) => void dav.handle(req, res))
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ask = (
    method: string,
    path: string,
    init: { body?: string; headers?: Record<string, string> } = {}
  ) =>
    fetch(`${base}${path}`, {
      method,
      body: init.body,
      headers: {
        authorization: `Basic ${btoa("ann:pw")}`,
        ...init.headers,
      },
    })
  return { drive, ask, base, close: () => server.close() }
}

test("paths", () => {
  expect(parsePath("/a/%E6%96%87/")).toEqual(["a", "文"])
  // Finder sends names decomposed; the cloud keeps them composed.
  expect(parsePath(`/${encodeURIComponent("é".normalize("NFD"))}`)).toEqual([
    "é",
  ])
  expect(parsePath("/a/../b")).toBeNull()
  expect(parsePath("/a/%2F")).toBeNull()
  expect(parsePath("/%E0%A4%A")).toBeNull()
})

test("Explorer's PROPPATCH gets a well-formed answer", async () => {
  const { ask, close } = await serve()
  await ask("PUT", "/a.txt", { body: "hi" })
  const answer = await ask("PROPPATCH", "/a.txt", {
    body: `<?xml version="1.0" encoding="utf-8" ?><D:propertyupdate xmlns:D="DAV:" xmlns:Z="urn:schemas-microsoft-com:"><D:set><D:prop><Z:Win32CreationTime>Mon, 21 Dec 2026 03:30:00 GMT</Z:Win32CreationTime><Z:Win32FileAttributes>00000020</Z:Win32FileAttributes></D:prop></D:set></D:propertyupdate>`,
  })
  expect(answer.status).toBe(207)
  const xml = await answer.text()
  // Once each: a second xmlns:D made Explorer throw the file away.
  expect(xml.match(/xmlns:D=/g)).toHaveLength(1)
  expect(xml).toContain(
    '<Win32CreationTime xmlns="urn:schemas-microsoft-com:"/>'
  )
  expect(xml).toContain(
    '<Win32FileAttributes xmlns="urn:schemas-microsoft-com:"/>'
  )
  close()
})

test("locks are given, refreshed and let go", async () => {
  const { ask, close } = await serve()
  // Locking a free name makes an empty file.
  const made = await ask("LOCK", "/new.txt", {
    body: `<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner><D:href>ann</D:href></D:owner></D:lockinfo>`,
  })
  expect(made.status).toBe(201)
  const token = made.headers.get("lock-token")!
  expect(token).toMatch(/^<opaquelocktoken:/)
  expect(await made.text()).toContain("<D:owner>ann</D:owner>")
  const refreshed = await ask("LOCK", "/new.txt", {
    headers: { if: `(${token})` },
  })
  expect(refreshed.status).toBe(200)
  expect(
    (await ask("UNLOCK", "/new.txt", { headers: { "lock-token": token } }))
      .status
  ).toBe(204)
  expect((await ask("GET", "/new.txt")).status).toBe(200)
  close()
})

test("PUT needs a known length", async () => {
  const { ask, close } = await serve()
  // Finder sends chunks with the size in its own header.
  const chunked = (headers: Record<string, string>) =>
    ask("PUT", "/c.bin", {
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("12345"))
          c.close()
        },
      }) as unknown as string,
      headers,
    })
  expect((await chunked({ "x-expected-entity-length": "5" })).status).toBe(201)
  expect(await (await ask("GET", "/c.bin")).text()).toBe("12345")
  expect((await chunked({})).status).toBe(411)
  close()
})

test("a refused upload is answered at once and the connection closed", async () => {
  const { base, close } = await serve()
  // Over the drive's space, before a byte of the body: a proxy in front
  // passes an answer on only once the body has gone, so the service must
  // not wait to read it.
  const socket = connect(Number(new URL(base).port), "127.0.0.1")
  await once(socket, "connect")
  socket.write(
    "PUT /big.bin HTTP/1.1\r\nHost: x\r\n" +
      `Authorization: Basic ${btoa("ann:pw")}\r\n` +
      `Content-Length: ${2 * 1024 ** 3}\r\n\r\n`
  )
  let answer = ""
  socket.on("data", (d) => (answer += d))
  await once(socket, "close")
  expect(answer).toStartWith("HTTP/1.1 507")
  expect(answer.toLowerCase()).toContain("connection: close")
  close()
})

test("litter is kept aside, small and for a while", async () => {
  const { drive, ask, close } = await serve()
  expect((await ask("PUT", "/.DS_Store", { body: "x" })).status).toBe(201)
  expect(
    (await ask("PUT", "/._big", { body: "y".repeat(300 * 1024) })).status
  ).toBe(201)
  expect((await ask("GET", "/.DS_Store")).status).toBe(200)
  expect((await ask("GET", "/._big")).status).toBe(404)
  expect(drive.root.children!.size).toBe(0)
  expect((await ask("DELETE", "/.DS_Store")).status).toBe(204)
  expect((await ask("PROPFIND", "/.DS_Store")).status).toBe(404)
  close()
})
