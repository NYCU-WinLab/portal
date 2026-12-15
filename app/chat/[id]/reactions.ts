import type { Reaction } from "@/components/reactions"

/** A reaction as list_messages gives it. */
export type ShownReaction = {
  emoji: string
  count: number
  mine: boolean
  people: {
    kind: "member" | "agent"
    id: string
    label: string
    note: string | null
  }[]
}

/** As the chips draw them: people by name, the reader as 你. */
export const shownReactions = (
  reactions: ShownReaction[] = [],
  me: string
): Reaction[] =>
  reactions.map((r) => ({
    ...r,
    people: r.people.map((p) =>
      p.kind === "member" && p.id === me
        ? "你"
        : // One line of plain text: the note goes in brackets.
          p.note
          ? `${p.label}（${p.note}）`
          : p.label
    ),
  }))

/** The reactions once the reader's own is added or taken back. */
export function reacted(
  reactions: ShownReaction[] = [],
  emoji: string,
  on: boolean,
  me: string
): ShownReaction[] {
  const person = { kind: "member" as const, id: me, label: "", note: null }
  const it = reactions.find((r) => r.emoji === emoji)
  if (!it)
    return on
      ? [...reactions, { emoji, count: 1, mine: true, people: [person] }]
      : reactions
  if (it.mine === on) return reactions
  const others = it.people.filter((p) => p.kind !== "member" || p.id !== me)
  return reactions
    .map((r) =>
      r === it
        ? {
            ...it,
            mine: on,
            count: it.count + (on ? 1 : -1),
            people: on && others.length < 10 ? [...others, person] : others,
          }
        : r
    )
    .filter((r) => r.count > 0)
}
