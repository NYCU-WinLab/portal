"use client"

import * as React from "react"

/** The surface of the chat window, which stays open over a page without
 * taking it over: a dialog the page beside it can still be used with. Escape
 * inside it closes it. */
export function WindowFrame({
  ref,
  label,
  onClose,
  children,
}: {
  ref?: React.Ref<HTMLDivElement>
  label: string
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      // Unsent text and files are seen by themselves (lib/new-version.ts).
      data-nothing-to-lose
      data-slot="chat-window"
      tabIndex={-1}
      onKeyDown={(event) => {
        // A menu or a dialog opened from here closes itself first.
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node)
        )
          return
        event.preventDefault()
        onClose()
      }}
      className="flex h-140 max-h-chat-window w-95 animate-in flex-col overflow-hidden rounded-menu border border-border bg-overlay text-body text-foreground shadow-md backdrop-blur-md duration-overlay fade-in-0 outline-none slide-in-from-bottom-2 motion-reduce:slide-in-from-bottom-0"
    >
      {children}
    </div>
  )
}
