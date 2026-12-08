import { describe, expect, test } from "bun:test"

import { openRooms, pickRoom, type Slot } from "./availability"

const slot = (start: string, end: string, free: string[], paid: string[]) =>
  ({ start, end, freeRooms: free, paidRooms: paid, labRooms: [] }) as Slot

const slots = [
  slot("10:00", "10:30", ["500A", "600A", "600B"], ["411", "412"]),
  slot("10:30", "11:00", ["600A", "600B"], ["411", "412", "500A"]),
]

describe("openRooms", () => {
  test("lists every room open for the whole span, free first", () => {
    expect(openRooms(slots, "10:00", "11:00")).toEqual([
      { room: "600B", paid: false },
      { room: "600A", paid: false },
      { room: "411", paid: true },
      { room: "412", paid: true },
    ])
  })

  test("starts with the room pickRoom would book", () => {
    expect(openRooms(slots, "10:00", "11:00")[0]).toEqual(
      pickRoom(slots, "10:00", "11:00")!
    )
  })

  test("is empty when the span runs off the grid", () => {
    expect(openRooms(slots, "10:00", "11:30")).toEqual([])
  })
})
