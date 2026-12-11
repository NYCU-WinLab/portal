"use client"

import * as React from "react"
import { useRouter, useSearchParams } from "next/navigation"

import type { Recap } from "@/lib/bento-recap"
import { dateLabel } from "@/lib/leave-dates"
import { ntd } from "@/lib/money"
import { cn } from "@/lib/utils"

import { markRecapSeen } from "./actions"

type Me = NonNullable<Recap["me"]>
type Lab = Recap["lab"]
type Tone = "primary" | "success" | "warning" | "destructive"
type Card = { tone: Tone; body: React.ReactNode }

const tones: Record<Tone, string> = {
  primary: "recap-tone-primary",
  success: "recap-tone-success",
  warning: "recap-tone-warning",
  destructive: "recap-tone-destructive",
}

// Big type that fills the card's width without breaking inside a word: it
// is laid out at its largest, measured, and scaled down through --fit. The
// measure is the longest text it will show (a count-up ends there).
function Fit({
  measure,
  children,
  max = 8,
}: {
  measure: string
  children: React.ReactNode
  max?: number
}) {
  const box = React.useRef<HTMLDivElement>(null)
  const probe = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const el = box.current
    const text = probe.current
    if (!el || !text) return
    const fit = () => {
      const largest = Math.min(max * 16, innerHeight * 0.2)
      text.style.setProperty("--fit", `${largest}px`)
      const room = el.clientWidth
      const px = Math.min(largest, (largest * room) / text.scrollWidth) * 0.98
      el.style.setProperty("--fit", `${px}px`)
    }
    fit()
    // Fonts load per glyph range, so a new name may widen after a moment.
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    observer.observe(text)
    return () => observer.disconnect()
  }, [measure, max])
  return (
    <div ref={box} className="relative w-full">
      <span
        ref={probe}
        aria-hidden
        className="invisible absolute top-0 left-0 text-recap-hero"
      >
        {measure}
      </span>
      <div className="text-recap-hero recap-ink tabular-nums">{children}</div>
    </div>
  )
}

// A number that counts up from 0 when its card opens.
function CountUp({ to, digits = 0 }: { to: number; digits?: number }) {
  const [value, setValue] = React.useState(0)
  React.useEffect(() => {
    let frame = 0
    let start: number | undefined
    const step = (now: number) => {
      start ??= now
      const done = Math.min(1, (now - start) / 1100)
      setValue(to * (1 - Math.pow(1 - done, 3)))
      if (done < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [to])
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

function Big({
  value,
  unit = "",
  prefix = "",
  digits = 0,
  max,
}: {
  value: number
  unit?: string
  prefix?: string
  digits?: number
  max?: number
}) {
  const final = value.toLocaleString("en-US", { minimumFractionDigits: digits })
  return (
    <Fit measure={`${prefix}${final}${unit ? "000" : ""}`} max={max}>
      {prefix}
      <CountUp to={value} digits={digits} />
      {unit && <span className="text-recap-unit">{unit}</span>}
    </Fit>
  )
}

const Kicker = ({ children }: { children: React.ReactNode }) => (
  <p className="text-title text-recap-quiet text-muted-foreground">
    {children}
  </p>
)
const Line = ({ children }: { children: React.ReactNode }) => (
  <p className="text-title font-medium">{children}</p>
)
const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-recap-quiet text-muted-foreground">{children}</p>
)
const Em = ({ children }: { children: React.ReactNode }) => (
  <span className="font-bold recap-ink">{children}</span>
)

function cardsOf(year: number, me: Me, lab: Lab): Card[] {
  const cards: Card[] = [
    {
      tone: "destructive",
      body: (
        <>
          <Kicker>
            {year} 年的 {me.orders} 次團訂，你參加了
          </Kicker>
          <Big value={me.joined} unit=" 團" />
          <Line>
            吃了 <Em>{me.dishes}</Em> 份，<Em>{me.kinds}</Em> 道不同的菜。
          </Line>
          <Line>
            花了 <Em>{ntd(me.spent)}</Em>。
          </Line>
        </>
      ),
    },
  ]
  if (me.favorite)
    cards.push({
      tone: "warning",
      body: (
        <>
          <Kicker>你的本命菜</Kicker>
          <p className="text-title text-recap-quiet">
            {me.favorite.restaurant} 的
          </p>
          <Fit measure={me.favorite.dish}>{me.favorite.dish}</Fit>
          <Line>
            點了 <Em>{me.favorite.count}</Em> 次，比其他菜都多。
          </Line>
          <Note>同名的菜在不同店算不同的菜。</Note>
        </>
      ),
    })
  if (me.rating)
    cards.push({
      tone: "success",
      body: (
        <>
          <Kicker>你打最高分的店</Kicker>
          <Fit measure={me.rating.top.restaurant}>
            {me.rating.top.restaurant}
          </Fit>
          <Big value={me.rating.top.average} digits={1} unit=" 星" max={5} />
          <Line>
            你評了 <Em>{me.rating.top.dishes}</Em> 道菜，平均{" "}
            {me.rating.top.average.toFixed(1)} 星。
          </Line>
          {me.rating.bottom && (
            <Note>
              最低分是{me.rating.bottom.restaurant}：
              {me.rating.bottom.average.toFixed(1)} 星，你還是點了{" "}
              {me.rating.bottom.orders} 團。
            </Note>
          )}
        </>
      ),
    })
  cards.push({
    tone: "primary",
    body: (
      <>
        <Kicker>你的冒險度</Kicker>
        <Big value={me.adventure.percent} unit="%" />
        <Line>
          {me.adventure.joined} 團裡有 <Em>{me.adventure.fresh}</Em>{" "}
          團，你點了沒吃過的菜。
        </Line>
        {me.adventure.beats !== null && (
          <Line>
            比 <Em>{me.adventure.beats}%</Em> 的人更敢點。
          </Line>
        )}
        <Note>
          一團算一次，只跟參加 10 團以上的 {me.adventure.peers} 人比。
        </Note>
      </>
    ),
  })
  if (me.solo.count > 0)
    cards.push({
      tone: "destructive",
      body: (
        <>
          <Kicker>只有你點過的菜</Kicker>
          <Big value={me.solo.count} unit=" 道" />
          {me.solo.examples.map((example) => (
            <p
              key={`${example.restaurant}${example.dish}`}
              className="text-title text-recap-quiet"
            >
              {example.restaurant} 的 {example.dish}
            </p>
          ))}
        </>
      ),
    })
  if (me.first.count > 0)
    cards.push({
      tone: "primary",
      body: (
        <>
          <Kicker>開團就點的手速</Kicker>
          <Big value={me.first.count} unit=" 團" />
          <Line>
            你是那一團 <Em>第 1 個</Em> 點餐的人。
          </Line>
          <Note>
            每 {me.first.every} 團有 1 團
            {me.first.rank !== null &&
              `，全實驗室第 ${me.first.rank} 高。只跟參加 10 團以上的 ${me.first.peers} 人比`}
            。
          </Note>
        </>
      ),
    })
  if (me.twin)
    cards.push({
      tone: "warning",
      body: (
        <>
          <Kicker>你的便當分身</Kicker>
          <Fit measure={me.twin.name}>{me.twin.name}</Fit>
          <Line>
            你們同一團時，每 <Em>{me.twin.every}</Em> 團就有 1 團點到同一道菜。
          </Line>
          <Note>只跟同團 15 次以上的人比，撞菜比例最高。</Note>
        </>
      ),
    })
  cards.push({
    tone: "success",
    body: (
      <>
        <Kicker>你的出席</Kicker>
        <Big value={me.attendance.percent} unit="%" />
        <div
          className="recap-dots"
          role="img"
          aria-label={`${me.orders} 次團訂，你到了 ${me.joined} 次`}
        >
          {me.attendance.sequence.map((came, index) => (
            <span
              key={index}
              className={cn(
                "aspect-square rounded-full",
                came ? "recap-fill" : "recap-ring"
              )}
            />
          ))}
        </div>
        <Line>
          {me.orders} 團到了 <Em>{me.joined}</Em> 團，最長連續{" "}
          <Em>{me.attendance.streak}</Em> 團沒缺。
        </Line>
        {me.attendance.streakRank !== null &&
          me.attendance.peersPercent !== null && (
            <Note>
              連續紀錄全實驗室第 {me.attendance.streakRank}。參加 10 團以上的{" "}
              {me.attendance.peers} 人，平均出席 {me.attendance.peersPercent}%。
            </Note>
          )}
      </>
    ),
  })
  cards.push({
    tone: "primary",
    body: (
      <>
        <Kicker>整個實驗室的 {year}</Kicker>
        <Big value={lab.spent} prefix="NT$" />
        <Line>
          <Em>{lab.orders}</Em> 次團訂，<Em>{lab.dishes.toLocaleString()}</Em>{" "}
          份便當。
        </Line>
        {lab.restaurant && (
          <Line>
            最常訂：{lab.restaurant.name} <Em>{lab.restaurant.count}</Em> 次。
          </Line>
        )}
        {lab.dish && (
          <Line>
            點最多：{lab.dish.restaurant} 的 {lab.dish.dish}{" "}
            <Em>{lab.dish.count}</Em> 份。
          </Line>
        )}
        {lab.busiest && lab.busiest.batches > 1 && (
          <Line>
            最熱鬧：{dateLabel(lab.busiest.date)}，
            <Em>{lab.busiest.batches}</Em> 批 <Em>{lab.busiest.dishes}</Em> 份。
          </Line>
        )}
      </>
    ),
  })
  cards.push({
    tone: "warning",
    body: (
      <>
        <Kicker>你的 {year} 稱號</Kicker>
        <Fit measure={me.title}>{me.title}</Fit>
        <Note>
          {me.favorite &&
            `${me.favorite.restaurant}的${me.favorite.dish} ${me.favorite.count} 次，`}
          {me.adventure.fresh} 團吃新菜，出席 {me.attendance.percent}%。
        </Note>
      </>
    ),
  })
  return cards
}

/** How long the last card stays before the recap closes by itself. */
const LAST_CARD_MS = 8000

// The recap over the whole screen. It stays mounted on /bento in December;
// it opens by itself the first time this year (seen false), and again from
// the corner's 回顧 (?recap=1). Opening it the first time records that it was
// seen, which refreshes the page; the open state lives here, so the refresh
// never closes it.
export function RecapPlayer({
  recap,
  me,
  lab,
}: {
  recap: { year: number; seen: boolean }
  me: Me
  lab: Lab
}) {
  const router = useRouter()
  const replay = useSearchParams().get("recap") === "1"
  const [open, setOpen] = React.useState(replay || !recap.seen)
  const [index, setIndex] = React.useState(0)
  const cards = React.useMemo(
    () => cardsOf(recap.year, me, lab),
    [recap.year, me, lab]
  )
  const marked = React.useRef(recap.seen)

  // 回顧 in the corner adds ?recap=1: open from the first card.
  const [lastReplay, setLastReplay] = React.useState(replay)
  if (replay !== lastReplay) {
    setLastReplay(replay)
    if (replay) {
      setIndex(0)
      setOpen(true)
    }
  }

  React.useEffect(() => {
    if (open && !marked.current) {
      marked.current = true
      void markRecapSeen()
    }
  }, [open])

  const close = React.useCallback(() => {
    setOpen(false)
    setIndex(0)
    if (replay) router.replace("/bento", { scroll: false })
  }, [replay, router])

  const go = React.useCallback(
    (step: number) => {
      if (step > 0 && index === cards.length - 1) return close()
      setIndex((current) =>
        Math.max(0, Math.min(cards.length - 1, current + step))
      )
    },
    [cards.length, close, index]
  )

  React.useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
      if (event.key === "ArrowRight" || event.key === " ") go(1)
      if (event.key === "ArrowLeft") go(-1)
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [open, go, close])

  React.useEffect(() => {
    if (!open || index !== cards.length - 1) return
    const timer = setTimeout(close, LAST_CARD_MS)
    return () => clearTimeout(timer)
  }, [open, index, cards.length, close])

  if (!open) return null
  const card = cards[index]
  return (
    <div
      role="dialog"
      aria-modal
      aria-label={`${recap.year} 便當回顧`}
      className={cn(
        "fixed inset-0 z-60 cursor-pointer overflow-hidden select-none recap-surface",
        tones[card.tone]
      )}
      onClick={(event) => go(event.clientX < innerWidth / 3 ? -1 : 1)}
    >
      <div className="absolute inset-x-0 top-0 flex items-center gap-4 px-4 pt-4">
        <div className="flex flex-1 gap-1">
          {cards.map((item, position) => (
            <span
              key={position}
              className={cn(
                "h-1 flex-1 rounded-full",
                position <= index ? "recap-fill" : "recap-soft"
              )}
            />
          ))}
        </div>
        <button
          type="button"
          className="relative text-muted-foreground transition-colors duration-state after:absolute after:-inset-2 hover:text-foreground"
          onClick={(event) => {
            event.stopPropagation()
            close()
          }}
        >
          關閉
        </button>
      </div>
      <section
        key={index}
        className="recap-box mx-auto flex h-full w-full max-w-2xl recap-rise flex-col justify-center gap-6 px-6 py-12"
      >
        {card.body}
      </section>
    </div>
  )
}
