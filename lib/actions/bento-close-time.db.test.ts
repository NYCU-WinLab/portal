import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"

// An order's closing time (issue 828) against a real, migrated Postgres
// named by INBOX_TEST_DATABASE_URL; skipped without one.
const url = process.env.INBOX_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const TAG = `closetest${randomBytes(3).toString("hex")}`

const { db } = await import("@/lib/db")
const { eq } = await import("drizzle-orm")
const schema = await import("@/lib/db/schema")
const { Refusal, runAction } = await import("@/lib/actions/define")
const bento = await import("@/lib/actions/bento")

type Actor = { userId: string; via: "web" }
let admin: Actor
let member: Actor
let restaurantId = ""
let menuItemId = ""

const run = <O>(action: unknown, actor: Actor, input: unknown) =>
  runAction(action as never, actor, input) as Promise<O>
type Created = { id: string; closesAt: Date | null }
const create = (more: object = {}) =>
  run<Created>(bento.createBentoOrder, admin, { restaurantId, ...more })
const update = (actor: Actor, orderId: string, closesAt: string | null) =>
  run<Created>(bento.updateBentoOrder, actor, { orderId, closesAt })

/** The time both reads give for an order. */
async function shown(orderId: string) {
  const { order } = await run<{ order: { closesAt: Date | null } }>(
    bento.getBentoOrder,
    member,
    { orderId }
  )
  const { orders } = await run<{ orders: Created[] }>(
    bento.listBentoOrders,
    member,
    { limit: 200 }
  )
  const listed = orders.find((row) => row.id === orderId)!
  expect(listed.closesAt).toEqual(order.closesAt)
  return order.closesAt?.toISOString() ?? null
}

async function refused(promise: Promise<unknown>, text: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(Refusal)
  expect(String(error)).toContain(text)
}

const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString()
const past = new Date(Date.now() - 60 * 1000).toISOString()

beforeAll(async () => {
  if (!url) return
  const [a, m] = await db
    .insert(schema.user)
    .values(
      ["admin", "member"].map((key) => ({
        name: `${TAG}${key}`,
        username: `${TAG}-${key}`,
        email: `${key}@${TAG}.test`,
        emailVerified: true,
      }))
    )
    .returning({ id: schema.user.id })
  admin = { userId: a.id, via: "web" }
  member = { userId: m.id, via: "web" }
  await db.insert(schema.admins).values({ app: "bento", userId: a.id })
  const [restaurant] = await db
    .insert(schema.bentoRestaurants)
    .values({ name: TAG, phone: "0" })
    .returning({ id: schema.bentoRestaurants.id })
  restaurantId = restaurant.id
  const [dish] = await db
    .insert(schema.bentoMenuItems)
    .values({ restaurantId, name: "飯", price: 100 })
    .returning({ id: schema.bentoMenuItems.id })
  menuItemId = dish.id
})

afterAll(async () => {
  if (!url) return
  await db
    .delete(schema.bentoOrders)
    .where(eq(schema.bentoOrders.restaurantId, restaurantId))
  await db
    .delete(schema.bentoRestaurants)
    .where(eq(schema.bentoRestaurants.id, restaurantId))
  await db.delete(schema.admins).where(eq(schema.admins.userId, admin.userId))
  for (const { userId } of [admin, member])
    await db.delete(schema.user).where(eq(schema.user.id, userId))
})

test.skipIf(!url)("an order opens with or without a closing time", async () => {
  const plain = await create()
  expect(plain.closesAt).toBeNull()
  expect(await shown(plain.id)).toBeNull()

  const timed = await create({ closesAt: soon })
  expect(timed.closesAt?.toISOString()).toBe(soon)
  expect(await shown(timed.id)).toBe(soon)

  await refused(create({ closesAt: past }), "截止時間已經過了")
})

test.skipIf(!url)("an admin sets and clears it while open", async () => {
  const { id } = await create()
  await update(admin, id, soon)
  expect(await shown(id)).toBe(soon)
  await refused(update(admin, id, past), "截止時間已經過了")
  await refused(update(member, id, null), "管理員權限")
  expect(await shown(id)).toBe(soon)
  await update(admin, id, null)
  expect(await shown(id)).toBeNull()

  await run(bento.closeBentoOrder, admin, { orderId: id })
  await refused(update(admin, id, soon), "這張訂單已經關了")
})

test.skipIf(!url)("an order past its time still takes lines", async () => {
  const { id } = await create()
  await db
    .update(schema.bentoOrders)
    .set({ closesAt: new Date(past) })
    .where(eq(schema.bentoOrders.id, id))
  const { total } = await run<{ total: number }>(
    bento.addBentoOrderItem,
    member,
    { orderId: id, items: [{ menuItemId }] }
  )
  expect(total).toBe(100)
  expect(await shown(id)).toBe(past)
})
