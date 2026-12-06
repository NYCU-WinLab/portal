import { describe, expect, test } from "bun:test"

import { appOfChange, backgroundChanges } from "@/lib/actions/registry"

describe("application background changes", () => {
  test.each(["lab_application_provisioning", "lab_application_retention"])(
    "%s is registered and stays off API keys",
    (name) => {
      expect(Object.hasOwn(backgroundChanges, name)).toBe(true)
      expect(backgroundChanges[name]).toBeNull()
      expect(appOfChange(name)).toBeNull()
    }
  )
})

test("the mail sender's announcement is registered and stays off API keys", async () => {
  // announceChange(MAIL_CHANGE) passes a constant, which api:check's
  // literal match cannot see.
  const { MAIL_CHANGE } = await import("@/lib/actions/mail")
  expect(Object.hasOwn(backgroundChanges, MAIL_CHANGE)).toBe(true)
  expect(appOfChange(MAIL_CHANGE)).toBeNull()
})
