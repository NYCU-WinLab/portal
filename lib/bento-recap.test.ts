import { describe, expect, test } from "bun:test"

import {
  buildRecap,
  type RecapOrder,
  recapYear,
  shortDish,
  shortRestaurant,
} from "./bento-recap"

describe("recapYear", () => {
  test("opens at 12/1 00:00 Taipei", () => {
    expect(recapYear(new Date("2026-11-30T15:59:59Z"))).toBeNull()
    expect(recapYear(new Date("2026-11-30T16:00:00Z"))).toBe(2026)
  })

  test("closes at 1/1 00:00 Taipei", () => {
    expect(recapYear(new Date("2026-12-31T15:59:59Z"))).toBe(2026)
    expect(recapYear(new Date("2026-12-31T16:00:00Z"))).toBeNull()
  })

  test("opens again the next December with that year", () => {
    expect(recapYear(new Date("2027-06-15T00:00:00Z"))).toBeNull()
    expect(recapYear(new Date("2027-12-10T00:00:00Z"))).toBe(2027)
  })
})

describe("names", () => {
  test("restaurant names lose branch and notes", () => {
    expect(shortRestaurant("一私麵宅新竹店（球球強力推薦湯）")).toBe(
      "一私麵宅新竹店"
    )
    expect(shortRestaurant("奉餡汁心餃子：新竹清大店")).toBe("奉餡汁心餃子")
    expect(shortRestaurant("沫飲 MORE IN 新竹關埔店")).toBe("沫飲")
    expect(shortRestaurant("Bistro 302 (新生聚)")).toBe("Bistro 302")
  })

  test("dishes lose the subsidy note only", () => {
    expect(shortDish("排骨飯（補120）")).toBe("排骨飯")
    expect(shortDish("滷肉飯(大)")).toBe("滷肉飯(大)")
  })
})

// A small lab: me, a twin who orders what I order, and 10 others.
let clock = 0
const at = () => new Date(Date.UTC(2026, 0, 1) + (clock += 1000))
function order(
  id: string,
  date: string,
  restaurantId: string,
  lines: [string, string][]
): RecapOrder {
  return {
    id,
    date,
    createdAt: at(),
    restaurantId,
    restaurant: restaurantId === "a" ? "甲店" : "乙店",
    lines: lines.map(([userId, name]) => ({
      userId,
      menuItemId: `${restaurantId}-${name}`,
      name,
      price: 100,
      createdAt: at(),
    })),
  }
}
const others = Array.from({ length: 10 }, (_, index) => `o${index}`)
const orders = Array.from({ length: 20 }, (_, index) =>
  order(
    `x${index}`,
    `2026-${String(1 + Math.floor(index / 2)).padStart(2, "0")}-0${1 + (index % 2)}`,
    index % 2 ? "b" : "a",
    [
      ...(index === 5
        ? []
        : ([["me", index < 4 ? "排骨飯" : `菜${index}`]] as [
            string,
            string,
          ][])),
      ["twin", index < 4 ? "排骨飯" : "雞腿飯"],
      ...others.map((userId): [string, string] => [userId, "雞腿飯"]),
    ]
  )
)
const names = new Map([["twin", "分身"]])

describe("buildRecap", () => {
  const recap = buildRecap({ year: 2026, me: "me", orders, ratings: [], names })
  const me = recap.me!

  test("counts orders joined, not orders held", () => {
    expect(me.orders).toBe(20)
    expect(me.joined).toBe(19)
    expect(me.attendance.sequence.filter(Boolean)).toHaveLength(19)
    expect(me.attendance.streak).toBe(14)
  })

  test("a dish is a dish at one restaurant", () => {
    // The same dish at restaurant a twice and at b twice: two dishes, 2 times each.
    expect(me.favorite?.count).toBe(2)
    expect(me.kinds).toBe(17)
  })

  test("the twin shares dishes, shown by name only", () => {
    expect(me.twin).toEqual({ name: "分身", every: 5 })
  })

  test("a member with no orders this year gets no personal cards", () => {
    const empty = buildRecap({
      year: 2026,
      me: "nobody",
      orders,
      ratings: [],
      names,
    })
    expect(empty.me).toBeNull()
    expect(empty.lab.orders).toBe(20)
  })
})
