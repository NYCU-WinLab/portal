import { afterAll, beforeAll, expect, test } from "bun:test"

import { apnsHeaders } from "@/lib/apns"

// The headers Apple files a push by; the topic comes from APNS_TOPIC.
const before = process.env.APNS_TOPIC
beforeAll(() => {
  process.env.APNS_TOPIC = "tw.winlab.app"
})
afterAll(() => {
  if (before === undefined) delete process.env.APNS_TOPIC
  else process.env.APNS_TOPIC = before
})

const push = { token: "0".repeat(64), server: "sandbox", payload: {} } as const
const NOW = 1_800_000_000_000

test("a widget push goes to the widgets topic as type widgets", () => {
  expect(apnsHeaders({ ...push, type: "widgets", priority: 5 }, NOW)).toEqual({
    "apns-topic": "tw.winlab.app.push-type.widgets",
    "apns-push-type": "widgets",
    "apns-priority": "5",
    "apns-expiration": "1800086400",
  })
})

test("alerts and calls keep their headers", () => {
  expect(
    apnsHeaders({ ...push, type: "alert", collapseId: "chat:1" }, NOW)
  ).toEqual({
    "apns-topic": "tw.winlab.app",
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-expiration": "1800086400",
    "apns-collapse-id": "chat:1",
  })
  expect(apnsHeaders({ ...push, type: "voip" }, NOW)).toEqual({
    "apns-topic": "tw.winlab.app.voip",
    "apns-push-type": "voip",
    "apns-priority": "10",
    "apns-expiration": "1800000060",
  })
})
