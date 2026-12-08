import { describe, expect, test } from "bun:test"

import {
  type ScheduleSnapshot,
  type WeekSnapshot,
  diffSchedule,
} from "@/lib/meeting-changes"

const week = (over: Partial<WeekSnapshot> = {}): WeekSnapshot => ({
  id: "w1",
  date: "2027-02-01",
  kind: "regular",
  holiday: null,
  presenterId: "a",
  paperId: null,
  title: null,
  slidesUrl: null,
  recordingUrl: null,
  notes: null,
  location: "EC411",
  startsAt: "15:30",
  questioners: [],
  ...over,
})

const snap = (
  weeks: WeekSnapshot[],
  presenters: [string, number][] = []
): ScheduleSnapshot => ({ weeks, presenters: new Map(presenters) })

describe("diffSchedule", () => {
  test("nothing changed records nothing", () => {
    expect(diffSchedule(snap([week()]), snap([week()]))).toEqual([])
  })

  test("a new presenter records only that field", () => {
    expect(
      diffSchedule(snap([week()]), snap([week({ presenterId: "b" })]))
    ).toEqual([
      {
        target: "week",
        date: "2027-02-01",
        presenterId: "b",
        before: { presenterId: "a" },
        after: { presenterId: "b" },
      },
    ])
  })

  test("a swap records both weeks", () => {
    const before = snap([
      week(),
      week({ id: "w2", date: "2027-02-15", presenterId: "b" }),
    ])
    const after = snap([
      week({ presenterId: "b" }),
      week({ id: "w2", date: "2027-02-15", presenterId: "a" }),
    ])
    expect(
      diffSchedule(before, after).map((c) => c.target === "week" && c.date)
    ).toEqual(["2027-02-01", "2027-02-15"])
  })

  test("a moved week is recorded under its new date", () => {
    const [change] = diffSchedule(
      snap([week()]),
      snap([week({ date: "2027-02-08" })])
    )
    expect(change).toEqual({
      target: "week",
      date: "2027-02-08",
      presenterId: "a",
      before: { date: "2027-02-01" },
      after: { date: "2027-02-08" },
    })
  })

  test("added and deleted weeks keep every field", () => {
    const added = diffSchedule(snap([]), snap([week()]))
    expect(added[0]).toMatchObject({
      before: null,
      after: { presenterId: "a" },
    })
    const deleted = diffSchedule(snap([week()]), snap([]))
    expect(deleted[0]).toMatchObject({
      before: { presenterId: "a" },
      after: null,
    })
  })

  test("manual questioner picks are recorded", () => {
    const [change] = diffSchedule(
      snap([week()]),
      snap([week({ questioners: ["c", "d"] })])
    )
    expect(change).toMatchObject({
      before: { questioners: [] },
      after: { questioners: ["c", "d"] },
    })
  })

  test("presenter list: added, moved and removed", () => {
    const changes = diffSchedule(
      snap(
        [],
        [
          ["a", 1],
          ["b", 2],
        ]
      ),
      snap(
        [],
        [
          ["b", 1],
          ["c", 3],
        ]
      )
    )
    expect(changes).toEqual([
      {
        target: "presenter",
        memberId: "b",
        before: { position: 2 },
        after: { position: 1 },
      },
      {
        target: "presenter",
        memberId: "c",
        before: null,
        after: { position: 3 },
      },
      {
        target: "presenter",
        memberId: "a",
        before: { position: 1 },
        after: null,
      },
    ])
  })
})
