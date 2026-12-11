import { afterAll, beforeAll, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHmac } from "node:crypto"
import { mkdtempSync, readFileSync } from "node:fs"
import { createServer, type Server } from "node:https"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  deliver,
  privateAddress,
  signature,
  webhookSecret,
  webhookUrlProblem,
} from "@/lib/inbox-webhook"

process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret"

test("only public https names", () => {
  expect(webhookUrlProblem("https://hooks.example.com/portal")).toBeNull()
  for (const bad of [
    "http://hooks.example.com/",
    "https://user:pw@hooks.example.com/",
    "https://10.0.0.1/",
    "https://[::1]/",
    "https://localhost/",
    "https://portal.svc/",
    "https://printer.local/",
    "https://intranet/",
    "not a url",
  ])
    expect(webhookUrlProblem(bad)).not.toBeNull()
})

test("private addresses are refused", () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
  ])
    expect(privateAddress(ip)).toBe(true)
  for (const ip of ["140.113.1.1", "8.8.8.8", "2001:4860:4860::8888"])
    expect(privateAddress(ip)).toBe(false)
})

test("the secret is per member and version", () => {
  const a = webhookSecret("u1", 1)
  expect(a).toStartWith("whsec_")
  expect(webhookSecret("u1", 1)).toBe(a)
  expect(webhookSecret("u1", 2)).not.toBe(a)
  expect(webhookSecret("u2", 1)).not.toBe(a)
})

let server: Server
let port = 0
const got: { headers: Record<string, unknown>; body: string }[] = []
let answer = 204

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "webhook-test-"))
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
    ],
    { stdio: "ignore" }
  )
  server = createServer(
    {
      key: readFileSync(join(dir, "key.pem")),
      cert: readFileSync(join(dir, "cert.pem")),
    },
    (req, res) => {
      let body = ""
      req.on("data", (c) => (body += c))
      req.on("end", () => {
        got.push({ headers: req.headers, body })
        res.writeHead(answer).end("ignored")
      })
    }
  )
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  port = (server.address() as { port: number }).port
})

afterAll(() => server?.close())

test("a delivery is signed over timestamp and body", async () => {
  const body = JSON.stringify({ id: 7, type: "inbox.test" })
  const result = await deliver(
    `https://localhost:${port}/hook`,
    { id: 7, type: "inbox.test", body },
    "whsec_x",
    { now: 1_700_000_000_000, insecure: true }
  )
  expect(result).toEqual({ ok: true })
  const { headers, body: received } = got.at(-1)!
  expect(received).toBe(body)
  expect(headers["x-portal-event-id"]).toBe("7")
  expect(headers["x-portal-timestamp"]).toBe("1700000000")
  const expected =
    "v1=" +
    createHmac("sha256", "whsec_x").update(`1700000000.${body}`).digest("hex")
  expect(headers["x-portal-signature"]).toBe(expected)
  expect(signature("whsec_x", 1700000000, body)).toBe(expected)
})

test("a failure says only its class", async () => {
  answer = 500
  const result = await deliver(
    `https://localhost:${port}/hook`,
    { id: 8, type: "inbox.test", body: "{}" },
    "whsec_x",
    { insecure: true }
  )
  expect(result).toEqual({ ok: false, error: "HTTP 500" })
  answer = 204
})

test("without the test switch a private address is never reached", async () => {
  const before = got.length
  const result = await deliver(
    `https://localhost:${port}/hook`,
    { id: 9, type: "inbox.test", body: "{}" },
    "whsec_x"
  )
  expect(result).toEqual({ ok: false, error: "網址指向內部位址" })
  expect(got.length).toBe(before)
})
