"use client"

import * as React from "react"

import type { Heading } from "@/lib/wiki/pages"
import { cn } from "@/lib/utils"

// The page's sections in the right margin. The section being read is the
// last heading that has scrolled past the top bar.
export function Toc({ outline }: { outline: Heading[] }) {
  const [current, setCurrent] = React.useState(outline[0]?.slug)
  React.useEffect(() => {
    const headings = outline
      .map((h) => document.getElementById(h.slug))
      .filter((el): el is HTMLElement => el !== null)
    const update = () => {
      let at = headings[0]?.id
      for (const el of headings)
        if (el.getBoundingClientRect().top < 120) at = el.id
      setCurrent(at)
    }
    update()
    window.addEventListener("scroll", update, { passive: true })
    return () => window.removeEventListener("scroll", update)
  }, [outline])
  return (
    <ul className="flex flex-col">
      {outline.map((h) => (
        <li key={h.slug} className={h.level === 3 ? "pl-4" : undefined}>
          <a
            href={`#${h.slug}`}
            aria-current={h.slug === current ? "location" : undefined}
            className={cn(
              "flex min-h-10 items-center py-1 transition-colors duration-state hover:text-foreground",
              h.slug === current
                ? "font-medium text-foreground"
                : "text-muted-foreground"
            )}
          >
            {h.text}
          </a>
        </li>
      ))}
    </ul>
  )
}
