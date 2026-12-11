import { and, asc, eq, gte, lte } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { buildRecap, type RecapOrder, recapYear } from "@/lib/bento-recap"
import { db } from "@/lib/db"
import {
  bentoMenuItems,
  bentoOrderItems,
  bentoOrders,
  bentoRatings,
  bentoRecapViews,
  bentoRestaurants,
  user,
} from "@/lib/db/schema"
import { Refusal } from "@/lib/refusal"

const closedMessage = "便當回顧只在 12 月開放"

export const getBentoRecap = defineAction({
  name: "get_bento_recap",
  title: "便當回顧",
  description:
    "The signed-in member's lunch recap for this year, open only in December (Taipei time): orders joined, dishes, money spent, the favorite dish at one restaurant, their own best and worst rated restaurant, how often they tried a new dish, dishes only they ordered, how often they ordered first, the member whose picks match theirs most (name only), attendance with the longest run, and the whole lab's year. Rates are per order joined, compared only with members who joined 10 orders or more. seen tells whether it has played for them this year.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const year = recapYear()
    if (!year) throw new Refusal(closedMessage)
    const [rows, ratings, [view]] = await Promise.all([
      db
        .select({
          orderId: bentoOrders.id,
          date: bentoOrders.date,
          orderCreatedAt: bentoOrders.createdAt,
          restaurantId: bentoOrders.restaurantId,
          restaurant: bentoRestaurants.name,
          userId: bentoOrderItems.userId,
          member: user.name,
          menuItemId: bentoOrderItems.menuItemId,
          name: bentoOrderItems.name,
          price: bentoOrderItems.price,
          createdAt: bentoOrderItems.createdAt,
        })
        .from(bentoOrderItems)
        .innerJoin(bentoOrders, eq(bentoOrders.id, bentoOrderItems.orderId))
        .innerJoin(
          bentoRestaurants,
          eq(bentoRestaurants.id, bentoOrders.restaurantId)
        )
        .innerJoin(user, eq(user.id, bentoOrderItems.userId))
        .where(
          and(
            eq(bentoOrders.status, "closed"),
            gte(bentoOrders.date, `${year}-01-01`),
            lte(bentoOrders.date, `${year}-12-31`)
          )
        )
        .orderBy(asc(bentoOrders.date), asc(bentoOrderItems.createdAt)),
      db
        .select({
          menuItemId: bentoRatings.menuItemId,
          restaurantId: bentoMenuItems.restaurantId,
          restaurant: bentoRestaurants.name,
          score: bentoRatings.score,
        })
        .from(bentoRatings)
        .innerJoin(
          bentoMenuItems,
          eq(bentoMenuItems.id, bentoRatings.menuItemId)
        )
        .innerJoin(
          bentoRestaurants,
          eq(bentoRestaurants.id, bentoMenuItems.restaurantId)
        )
        .where(eq(bentoRatings.userId, actor.userId)),
      db
        .select({ seenAt: bentoRecapViews.seenAt })
        .from(bentoRecapViews)
        .where(
          and(
            eq(bentoRecapViews.userId, actor.userId),
            eq(bentoRecapViews.year, year)
          )
        ),
    ])
    const orders = new Map<string, RecapOrder>()
    const names = new Map<string, string>()
    for (const row of rows) {
      names.set(row.userId, row.member)
      const order = orders.get(row.orderId) ?? {
        id: row.orderId,
        date: row.date,
        createdAt: row.orderCreatedAt,
        restaurantId: row.restaurantId,
        restaurant: row.restaurant,
        lines: [],
      }
      order.lines.push({
        userId: row.userId,
        menuItemId: row.menuItemId,
        name: row.name,
        price: row.price,
        createdAt: row.createdAt,
      })
      orders.set(row.orderId, order)
    }
    return {
      seen: Boolean(view),
      ...buildRecap({
        year,
        me: actor.userId,
        orders: [...orders.values()],
        ratings,
        names,
      }),
    }
  },
})

export const markBentoRecapSeen = defineAction({
  name: "mark_bento_recap_seen",
  title: "看過便當回顧",
  description:
    "Records that this year's lunch recap has played for the signed-in member, so the bento page stops opening it by itself on every device. Open only in December.",
  kind: "mutation",
  additive: true,
  idempotent: true,
  input: z.object({}),
  run: async (actor) => {
    const year = recapYear()
    if (!year) throw new Refusal(closedMessage)
    await db
      .insert(bentoRecapViews)
      .values({ userId: actor.userId, year })
      .onConflictDoNothing()
    return { year }
  },
})
