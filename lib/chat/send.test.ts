import { afterEach, beforeEach, expect, test } from "bun:test"

import { sendMessage } from "./send"

// The chat pages' send (issue 519): what a deploy, a lost network, a
// refusal and an expired session each turn into.

const message = { channel_id: "c", body: "", attachment_ids: ["f"] }
const realFetch = globalThis.fetch
const refs: string[] = []
let answers: (() => Response | Promise<Response>)[] = []

beforeEach(() => {
  refs.length = 0
  Object.defineProperty(globalThis.navigator, "onLine", {
    value: true,
    configurable: true,
  })
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    refs.push(JSON.parse(String(init.body)).client_ref)
    return (answers.length > 1 ? answers.shift()! : answers[0])()
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = realFetch
})

const send = () => sendMessage({ ...message, client_ref: "r1" }, [0, 0])
const json = (status: number, data: object) => () =>
  Response.json(data, { status })
const bad = () => new Response("bad gateway", { status: 502 })
const gone = () => Promise.reject(new TypeError("Failed to fetch"))

test("a restart in between is tried again as the same message", async () => {
  answers = [bad, gone, json(200, { message_id: "m" })]
  expect(await send()).toEqual({})
  expect(refs).toEqual(["r1", "r1", "r1"])
})

test("a portal that stays down says so and leaves it unsent", async () => {
  answers = [bad]
  const answer = await send()
  expect(answer.unsent).toBe("server")
  expect(answer.error).toContain("內容還在")
  expect(refs).toHaveLength(3)
})

test("no network ends at once", async () => {
  Object.defineProperty(globalThis.navigator, "onLine", { value: false })
  answers = [gone]
  expect((await send()).unsent).toBe("offline")
  expect(refs).toHaveLength(1)
})

test("a 502 is tried again even when the browser thinks it is offline", async () => {
  Object.defineProperty(globalThis.navigator, "onLine", { value: false })
  answers = [bad, json(200, { message_id: "m" })]
  expect(await send()).toEqual({})
})

test("a refusal is final and keeps its own words", async () => {
  answers = [json(400, { error: "頻道已封存" })]
  expect(await send()).toEqual({ error: "頻道已封存" })
  expect(refs).toHaveLength(1)
})

test("signed out is final and can be sent again later", async () => {
  answers = [json(401, { error: "請先登入" })]
  expect((await send()).unsent).toBe("signed-out")
  expect(refs).toHaveLength(1)
})
