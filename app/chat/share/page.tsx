import { PortalShell } from "@/components/portal-shell"
import { readCards } from "@/lib/actions/cards"
import { listChannels } from "@/lib/actions/chat"
import { runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"
import { refKey, refOf } from "@/lib/chat/refs"

import { chatNav, chatPage } from "../nav"
import { ShareForm } from "./form"

export const dynamic = "force-dynamic"

// The installed app's share target (issue 518): a link shared from another
// app arrives here as ?title=&text=&url= and goes to one conversation. An
// object page of the portal sends its card this way, as ?card=<kind>:<id>
// (issue 662).
export default async function SharePage({
  searchParams,
}: {
  searchParams: Promise<{
    title?: string
    text?: string
    url?: string
    card?: string
  }>
}) {
  const { title, text, url, card } = await searchParams
  const body = [title, text, url]
    .map((part) => part?.trim())
    .filter(
      (part, i, all): part is string =>
        !!part && !all.slice(0, i).includes(part)
    )
    .join("\n")
    .slice(0, 5000)
  const actor = await requireActor("/chat/share")
  const ref = refOf(card)
  const [{ channels }, cards] = await Promise.all([
    runAction(listChannels, actor, {}),
    ref ? readCards(actor, [ref]) : null,
  ])
  return (
    <PortalShell
      page={chatPage}
      trail={[{ label: "分享", href: "/chat/share", tip: "分享" }]}
      nav={chatNav}
    >
      <ShareForm
        body={body}
        card={ref && cards ? { ref, shown: cards[refKey(ref)] } : undefined}
        channels={channels.map((c) => ({
          value: c.id,
          // The note too: a nickname alone may send it to the wrong person.
          label:
            c.kind === "dm"
              ? [c.name, c.peer?.note].filter(Boolean).join(" ")
              : `#${c.name}`,
        }))}
      />
    </PortalShell>
  )
}
