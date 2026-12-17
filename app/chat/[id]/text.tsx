import * as React from "react"

import type { Components } from "react-markdown"

import { Markdown } from "@/components/markdown"
import { Mention } from "@/components/message-list"

const tz = "Asia/Taipei"
export const day = (at: string) =>
  new Date(at).toLocaleDateString("zh-TW", { timeZone: tz })
export const clock = (at: string) =>
  new Date(at).toLocaleTimeString("zh-TW", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
/** The time today; with the date on any other day, and the year in another. */
export const stamp = (at: string) => {
  const now = new Date().toISOString()
  if (day(at) === day(now)) return clock(at)
  const year = (d: string) =>
    new Date(d).toLocaleDateString("zh-TW", { timeZone: tz, year: "numeric" })
  return `${year(at) === year(now) ? day(at).replace(/^\d+\//, "") : day(at)} ${clock(at)}`
}
export const dayLabel = (at: string) => {
  const d = new Date(at)
  if (day(at) === day(new Date().toISOString())) return "今天"
  if (day(at) === day(new Date(Date.now() - 864e5).toISOString())) return "昨天"
  return d.toLocaleDateString("zh-TW", {
    timeZone: tz,
    month: "numeric",
    day: "numeric",
    weekday: "short",
  })
}

type Node = {
  type: string
  value?: string
  children?: Node[]
  data?: Record<string, unknown>
}

const HANDLE = /(@[\p{L}\p{N}_.-]+)/gu

// Marks @account and @handle in the text of a message, never inside code or a
// link (an email address is a link). A full stop or a dash after a handle
// belongs to the sentence.
function mentions() {
  const walk = (node: Node) => {
    const children = node.children
    if (!children || node.type === "link") return
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (child.type !== "text" || !child.value?.includes("@")) {
        walk(child)
        continue
      }
      const parts = child.value.split(HANDLE)
      const nodes: Node[] = parts.flatMap((p, n): Node[] => {
        if (!(n % 2)) return p ? [{ type: "text", value: p }] : []
        const handle = p.slice(1).replace(/[.-]+$/, "")
        const mention: Node = {
          type: "mention",
          data: {
            hName: "span",
            hProperties: { dataMention: handle },
            hChildren: [{ type: "text", value: `@${handle}` }],
          },
        }
        const rest = p.slice(1 + handle.length)
        return rest ? [mention, { type: "text", value: rest }] : [mention]
      })
      children.splice(i, 1, ...nodes)
      i += nodes.length - 1
    }
  }
  return (tree: Node) => walk(tree)
}

const plugins = [mentions]
const nobody: Record<string, string> = {}

/** A message's text as Markdown (`message` mode in components/markdown.tsx:
 * line breaks and stray marks stay as typed), with @account and @handle
 * marked. The text keeps the handle, which never changes; whoever is in the
 * channel shows by their name here. `inline` for a line inside a paragraph,
 * such as a poll's question. */
export const Body = React.memo(function Body({
  text,
  called = nobody,
  inline = false,
}: {
  text: string
  called?: Record<string, string>
  inline?: boolean
}) {
  const components = React.useMemo<Components>(
    () => ({
      span: ({ node, ...props }) => {
        void node
        const handle = (props as Record<string, unknown>)["data-mention"]
        if (typeof handle !== "string") return <span {...props} />
        const name = called[handle.toLowerCase()]
        return <Mention>{name ? `@${name}` : `@${handle}`}</Mention>
      },
    }),
    [called]
  )
  return (
    <Markdown
      message
      inline={inline}
      remarkPlugins={plugins}
      components={components}
    >
      {text}
    </Markdown>
  )
})
