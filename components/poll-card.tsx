import * as React from "react"
import { CheckIcon, ClockIcon } from "lucide-react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"

type PollOption = {
  id: string
  label: string
  count: number
  /** The reader chose it. */
  mine: boolean
  /** The first few who did; the rest show in the count. */
  people?: { name: string; image?: string | null }[]
}

/** Faces shown beside an option's count. */
const FACES = 3

// A poll inside a chat message, in the same frame as an announcement: the
// question, then a row per option that is the vote itself. Pressing one
// chooses it, pressing it again takes it back. Counts and faces show from the
// start, so nobody votes to see where it stands. Once it is closed, or
// without onVote, the rows only show.
function PollCard({
  question,
  options,
  multiple = false,
  closed = false,
  closes,
  voters,
  onVote,
  onVoters,
  className,
  ...props
}: Omit<React.ComponentProps<"article">, "children"> & {
  question: React.ReactNode
  options: PollOption[]
  /** Several options may be chosen: their marks are checks, faint until
   * chosen, not dots. */
  multiple?: boolean
  closed?: boolean
  /** When it closes, already in words: "今天 11:00 截止". */
  closes?: React.ReactNode
  /** How many people voted, each once. */
  voters: number
  /** Chooses an option (on) or takes it back. */
  onVote?: (id: string, on: boolean) => void
  /** Opens the list of who chose what. */
  onVoters?: () => void
}) {
  const open = !closed && !!onVote
  const most = Math.max(0, ...options.map((o) => o.count))
  const people = `${voters} 人投票`
  return (
    <article
      data-slot="poll-card"
      data-closed={closed || undefined}
      className={cn(
        "mt-1 flex w-full max-w-prose flex-col gap-1 rounded-control border border-border px-4 py-3",
        className
      )}
      {...props}
    >
      <p className="font-semibold wrap-anywhere">{question}</p>
      <div
        role="group"
        aria-label={multiple ? "選項，可複選" : "選項"}
        className="flex flex-col"
      >
        {options.map((option) => (
          <OptionRow
            key={option.id}
            option={option}
            multiple={multiple}
            share={voters ? option.count / voters : 0}
            first={closed && option.count > 0 && option.count === most}
            onPress={open ? () => onVote(option.id, !option.mine) : undefined}
          />
        ))}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-muted-foreground tabular-nums">
        {onVoters && voters > 0 ? (
          <button
            type="button"
            onClick={onVoters}
            className="relative rounded-control font-medium text-primary outline-none after:absolute after:-inset-2 focus-visible:ring-3 focus-visible:ring-primary/30"
          >
            {people}
          </button>
        ) : (
          <span>{people}</span>
        )}
        {(closed || closes) && (
          <span
            data-slot="poll-card-closes"
            className="flex items-center gap-1.5"
          >
            <ClockIcon aria-hidden className="size-4" />
            {closed ? "已截止" : closes}
          </span>
        )}
      </div>
    </article>
  )
}

function OptionRow({
  option: { label, count, mine, people = [] },
  multiple,
  share,
  first,
  onPress,
}: {
  option: PollOption
  multiple: boolean
  /** The part of the voters who chose it, 0 to 1. */
  share: number
  /** It has the most votes of a closed poll. */
  first: boolean
  onPress?: () => void
}) {
  const content = (
    <>
      <span className="flex w-full min-w-0 items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border border-input transition-colors duration-state",
            mine && "border-primary bg-primary text-primary-foreground",
            !onPress && !mine && "invisible"
          )}
        >
          {multiple ? (
            <CheckIcon
              strokeWidth={3}
              className={cn("size-3.5", !mine && "text-input")}
            />
          ) : (
            mine && <span className="size-2 rounded-full bg-current" />
          )}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 text-left wrap-anywhere",
            first && "font-semibold"
          )}
        >
          {label}
        </span>
        {people.length > 0 && (
          <span aria-hidden className="flex shrink-0 -space-x-1">
            {people.slice(0, FACES).map((person, i) => (
              <Avatar key={i} className="size-6">
                {person.image && <AvatarImage src={person.image} alt="" />}
                <AvatarFallback>{person.name.slice(0, 1)}</AvatarFallback>
              </Avatar>
            ))}
          </span>
        )}
        <span
          className={cn(
            "min-w-5 shrink-0 text-right tabular-nums",
            first ? "font-semibold" : "text-muted-foreground"
          )}
        >
          {count}
          <span className="sr-only"> 票</span>
        </span>
      </span>
      <span aria-hidden className="block w-full pl-8">
        <Progress value={Math.round(share * 100)} />
      </span>
    </>
  )
  const row = "flex min-h-11 w-full flex-col justify-center gap-1 py-1.5"
  return onPress ? (
    <button
      type="button"
      aria-pressed={mine}
      onClick={onPress}
      className={cn(
        row,
        "rounded-control outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      )}
    >
      {content}
    </button>
  ) : (
    <div className={row}>
      {content}
      {mine && <span className="sr-only">你的選擇</span>}
    </div>
  )
}

export { PollCard, type PollOption }
