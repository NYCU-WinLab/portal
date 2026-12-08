// What changed in the lab meeting schedule between two snapshots, one taken
// before an action ran and one after it, so meeting_changes holds one row
// per week or presenter that changed. Pure: the snapshots come from
// lib/actions/meetings-shared.ts.

/** A week as recorded: every field an admin or presenter can change. */
export type WeekSnapshot = {
  id: string
  date: string
  kind: string
  holiday: string | null
  presenterId: string | null
  paperId: string | null
  title: string | null
  slidesUrl: string | null
  recordingUrl: string | null
  notes: string | null
  location: string
  startsAt: string
  /** Manual questioner picks, sorted; automatic seats are not recorded. */
  questioners: string[]
}

export type ScheduleSnapshot = {
  weeks: WeekSnapshot[]
  /** Presenter list: member id to position. */
  presenters: Map<string, number>
}

export type ScheduleChange =
  | {
      target: "week"
      date: string
      /** The week's presenter after the change (before it, when deleted). */
      presenterId: string | null
      before: Record<string, unknown> | null
      after: Record<string, unknown> | null
    }
  | {
      target: "presenter"
      memberId: string
      before: { position: number } | null
      after: { position: number } | null
    }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function fields(week: WeekSnapshot): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(week).filter(([key]) => key !== "id")
  )
}

/** Weeks by id (a moved week keeps its id), then presenters by member. */
export function diffSchedule(
  before: ScheduleSnapshot,
  after: ScheduleSnapshot
): ScheduleChange[] {
  const changes: ScheduleChange[] = []
  const was = new Map(before.weeks.map((week) => [week.id, week]))
  const now = new Map(after.weeks.map((week) => [week.id, week]))
  for (const week of after.weeks) {
    const old = was.get(week.id)
    if (!old) {
      changes.push({
        target: "week",
        date: week.date,
        presenterId: week.presenterId,
        before: null,
        after: fields(week),
      })
      continue
    }
    const from: Record<string, unknown> = {}
    const to: Record<string, unknown> = {}
    const oldFields = fields(old)
    for (const [key, value] of Object.entries(fields(week)))
      if (!same(oldFields[key], value)) {
        from[key] = oldFields[key]
        to[key] = value
      }
    if (Object.keys(to).length)
      changes.push({
        target: "week",
        date: week.date,
        presenterId: week.presenterId,
        before: from,
        after: to,
      })
  }
  for (const week of before.weeks)
    if (!now.has(week.id))
      changes.push({
        target: "week",
        date: week.date,
        presenterId: week.presenterId,
        before: fields(week),
        after: null,
      })
  for (const [memberId, position] of after.presenters) {
    const old = before.presenters.get(memberId)
    if (old !== position)
      changes.push({
        target: "presenter",
        memberId,
        before: old === undefined ? null : { position: old },
        after: { position },
      })
  }
  for (const [memberId, position] of before.presenters)
    if (!after.presenters.has(memberId))
      changes.push({
        target: "presenter",
        memberId,
        before: { position },
        after: null,
      })
  return changes
}
