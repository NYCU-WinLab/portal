import { expect, test } from "bun:test"
import { ADMIN, NOW } from "../testing/fixtures"
import { LabApplicationInvite, InviteName } from "./invite"
import { TokenHash } from "./values"

const DAY = 24 * 60 * 60 * 1000
const ID = "11111111-1111-4111-8111-111111111111"
const APP_ID = "22222222-2222-4222-8222-222222222222"
const HASH = TokenHash.parse("a".repeat(64))
const T0 = NOW
const exp = new Date(NOW.getTime() + 7 * DAY)
const fresh = () =>
  LabApplicationInvite.create({
    id: ID,
    name: "王小明",
    tokenHash: HASH,
    createdBy: ADMIN.id,
    now: T0,
    expiresAt: exp,
  })

test("valid until one millisecond before expiry", () => {
  expect(fresh().valid(new Date(exp.getTime() - 1))).toBe(true)
  expect(fresh().valid(exp)).toBe(false)
  expect(fresh().status(exp)).toBe("expired")
})
test("used beats revoked beats expired", () => {
  const used = fresh().use(APP_ID, T0)
  expect(used.status(new Date(exp.getTime() + DAY))).toBe("used")
  expect(used.snapshot.usedByApplicationId).toBe(APP_ID)
  expect(
    fresh()
      .revoke(ADMIN.id, T0)!
      .status(new Date(exp.getTime() + 1))
  ).toBe("revoked")
})
test("use of an invalid invite is link_invalid", () => {
  // Expiry does not stop a confirm; the verify token bounds the time.
  expect(fresh().use(APP_ID, exp).status(exp)).toBe("used")
  expect(() => fresh().revoke(ADMIN.id, T0)!.use(APP_ID, T0)).toThrow(
    /link_invalid/
  )
})
test("revoke twice is unchanged; a used invite cannot be revoked", () => {
  expect(fresh().revoke(ADMIN.id, T0)!.revoke(ADMIN.id, T0)).toBeNull()
  expect(() => fresh().use(APP_ID, T0).revoke(ADMIN.id, T0)).toThrow(
    /wrong_state/
  )
})
test("five verify mails, not six", () => {
  let i = fresh()
  for (let n = 0; n < 5; n++) {
    expect(i.canMailVerify()).toBe(true)
    i = i.countVerifyMail()
  }
  expect(i.snapshot.submitCount).toBe(5)
  expect(i.canMailVerify()).toBe(false)
})
test("commands return new instances", () => {
  const a = fresh()
  a.use(APP_ID, T0)
  expect(a.snapshot.usedAt).toBeNull()
})
test("InviteName trims and bounds the length", () => {
  expect(InviteName.parse("  王小明 ")).toBe("王小明")
  expect(InviteName.parse("a".repeat(64))).toHaveLength(64)
  expect(() => InviteName.parse("   ")).toThrow(/invalid_input:invite_name/)
  expect(() => InviteName.parse("a".repeat(65))).toThrow(
    /invalid_input:invite_name/
  )
})
