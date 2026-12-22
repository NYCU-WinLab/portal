"use client"

import * as React from "react"
import { Slider as SliderPrimitive } from "@base-ui/react/slider"
import { cn } from "@/lib/utils"

/** How far a mouse wheel turns in one notch, for one keyStep. */
const NOTCH = 100

// One value on a line, set by feel: a volume, a position in a song. Drag it,
// click the line, or focus it and use the arrow keys (keyStep each, Shift or
// Page for 10). With wheel, turning the wheel over it moves it too, so only
// use that where the page does not need to scroll past it. The number is not
// on screen; screen readers hear valueText. Label it with aria-label.
function Slider({
  value,
  onValueChange,
  onValueCommitted,
  min = 0,
  max = 100,
  step = 1,
  keyStep = step,
  wheel = false,
  disabled,
  valueText,
  className,
  "aria-label": label,
}: {
  value: number
  onValueChange: (value: number) => void
  /** Once, when a drag or a key press ends. */
  onValueCommitted?: (value: number) => void
  min?: number
  max?: number
  step?: number
  keyStep?: number
  wheel?: boolean
  disabled?: boolean
  /** What a screen reader says for a value, such as "45%". */
  valueText?: (value: number) => string
  className?: string
  "aria-label": string
}) {
  const root = React.useRef<HTMLDivElement>(null)
  // Turns and presses faster than a render each count from the last one.
  const latest = React.useRef(value)
  React.useEffect(() => {
    latest.current = value
  }, [value])
  const move = React.useEffectEvent((by: number) => {
    const next = Math.min(max, Math.max(min, latest.current + by))
    if (disabled || next === latest.current) return
    latest.current = next
    onValueChange(next)
    onValueCommitted?.(next)
  })

  // React listens to the wheel passively, which cannot keep the page still.
  React.useEffect(() => {
    const element = root.current
    if (!wheel || !element) return
    let turned = 0
    const turn = (event: WheelEvent) => {
      event.preventDefault()
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      turned += (event.deltaX - event.deltaY) * (lines ? 33 : 1)
      const steps = Math.trunc(turned / NOTCH)
      if (!steps) return
      turned -= steps * NOTCH
      move(steps * keyStep)
    }
    element.addEventListener("wheel", turn, { passive: false })
    return () => element.removeEventListener("wheel", turn)
  }, [wheel, keyStep])

  return (
    <SliderPrimitive.Root
      ref={root}
      data-slot="slider"
      value={value}
      onValueChange={(next) => {
        latest.current = next
        onValueChange(next)
      }}
      onValueCommitted={(next) => onValueCommitted?.(next)}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onKeyDownCapture={(event) => {
        const by = {
          ArrowRight: keyStep,
          ArrowUp: keyStep,
          ArrowLeft: -keyStep,
          ArrowDown: -keyStep,
        }[event.key]
        if (!by || event.shiftKey) return
        event.preventDefault()
        event.stopPropagation()
        move(by)
      }}
      // px-2, half the thumb: at both ends it stays inside the slider.
      className={cn("w-full px-2 data-disabled:opacity-50", className)}
    >
      <SliderPrimitive.Control className="flex h-10 w-full cursor-pointer touch-none items-center select-none data-disabled:cursor-not-allowed">
        <SliderPrimitive.Track className="h-1 w-full rounded-full bg-input">
          <SliderPrimitive.Indicator className="rounded-full bg-primary" />
          <SliderPrimitive.Thumb
            aria-label={label}
            getAriaValueText={valueText && ((_, now) => valueText(now))}
            className="size-4 rounded-full bg-primary outline-none after:absolute after:-inset-3 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
