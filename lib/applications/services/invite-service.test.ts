import { describe, expect, test } from "bun:test"

import { Refusal } from "@/lib/refusal"

import { ApplicationRefusal } from "../domain/refusal"
import { RetentionPolicy } from "../domain/policies"
import { FixedClock } from "../testing/clock"
import { FakeAuthority } from "../testing/fakes"
import { ADMIN, NOW } from "../testing/fixtures"
import {
  InMemoryApplicationStore,
  InMemorySettingsStore,
} from "../testing/memory-store"
import { SequentialTokens } from "../testing/tokens"
import { InviteService } from "./invite-service"

const DAY = 24 * 3_600_000
const OTHER = "00000000-0000-4000-8000-000000000099"
const SITE = "https://apply.example.test"
const T1 = "test00000000000000000001"

async function setup(opts: { noSite?: boolean } = {}) {
  const store = await InMemoryApplicationStore.create()
  const settings = new InMemorySettingsStore({
    [ADMIN.id]: { name: "管理員", email: "admin@winlab.tw" },
  })
  if (!opts.noSite) await settings.setApplySite(SITE, ADMIN.id, NOW)
  const tokens = new SequentialTokens()
  const clock = new FixedClock()
  let n = 0
  const svc = new InviteService({
    store,
    authority: new FakeAuthority({ accountsAdminIds: [ADMIN.id] }),
    settings,
    tokens,
    retention: new RetentionPolicy(),
    clock,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  })
  return { svc, store, tokens, clock }
}

describe("InviteService", () => {
  test("only accounts admins may create, list or revoke", async () => {
    const { svc } = await setup()
    for (const run of [
      () => svc.create(OTHER, "王小明"),
      () => svc.list(OTHER),
      () => svc.revoke(OTHER, "x"),
    ]) {
      const error = await run().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Refusal)
      expect(error).not.toBeInstanceOf(ApplicationRefusal)
    }
  })

  test("create returns the link once and stores only the hash", async () => {
    const { svc, store, tokens } = await setup()
    const r = await svc.create(ADMIN.id, " 王小明 ")
    expect(r.link).toBe(`${SITE}/invite?token=${T1}`)
    expect(r.expiresAt).toBe(new Date(NOW.getTime() + 7 * DAY).toISOString())
    const [v] = await svc.list(ADMIN.id)
    expect(v).toMatchObject({
      id: r.id,
      name: "王小明",
      createdBy: ADMIN.id,
      status: "active",
      usedAt: null,
    })
    expect(JSON.stringify(v)).not.toContain(T1)
    expect((await store.reader.inviteByToken(tokens.hash(T1)))!.id).toBe(r.id)
  })

  test("create refuses when the apply site is unset", async () => {
    const { svc } = await setup({ noSite: true })
    const error = await svc.create(ADMIN.id, "王小明").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Refusal)
    expect((error as Error).message).toContain("設定")
  })

  test("create refuses a blank or too long name", async () => {
    const { svc } = await setup()
    for (const name of ["  ", "x".repeat(200)]) {
      const error = await svc.create(ADMIN.id, name).catch((e: unknown) => e)
      expect((error as Error).message).toBe("invalid_input:invite_name")
    }
  })

  test("list shows active, used, expired and revoked", async () => {
    const { svc, store, clock } = await setup()
    const a = await svc.create(ADMIN.id, "a")
    const b = await svc.create(ADMIN.id, "b")
    const c = await svc.create(ADMIN.id, "c")
    await svc.revoke(ADMIN.id, b.id)
    await store.transaction(async (uow) => {
      const inv = await uow.lockInvite(c.id)
      await uow.saveInvite(inv!.use("app-1", NOW))
    })
    clock.advance(8 * DAY)
    const d = await svc.create(ADMIN.id, "d")
    const status = Object.fromEntries(
      (await svc.list(ADMIN.id)).map((v) => [v.id, v.status])
    )
    expect(status).toEqual({
      [a.id]: "expired",
      [b.id]: "revoked",
      [c.id]: "used",
      [d.id]: "active",
    })
  })

  test("revoke is idempotent; a used invite is wrong_state; an unknown id is refused", async () => {
    const { svc, store } = await setup()
    const a = await svc.create(ADMIN.id, "a")
    const c = await svc.create(ADMIN.id, "c")
    expect(await svc.revoke(ADMIN.id, a.id)).toEqual({ ok: true })
    expect(await svc.revoke(ADMIN.id, a.id)).toEqual({ ok: true })
    await store.transaction(async (uow) => {
      const inv = await uow.lockInvite(c.id)
      await uow.saveInvite(inv!.use("app-1", NOW))
    })
    const used = await svc.revoke(ADMIN.id, c.id).catch((e: unknown) => e)
    expect((used as ApplicationRefusal).code).toBe("wrong_state")
    const missing = await svc.revoke(ADMIN.id, "nope").catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(Refusal)
    expect((missing as Error).message).toBe("找不到這條申請邀請")
  })
})
