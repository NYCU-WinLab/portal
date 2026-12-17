import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listMemes } from "@/lib/actions/gallery-memes"
import { requireActor } from "@/lib/auth/session"

import { galleryNav, galleryPage } from "@/app/gallery/nav"

import { MemeGrid } from "./meme-grid"

export const dynamic = "force-dynamic"

// The meme area (issue 704): what members keep to send in chat. ?m=<id>
// opens one, which is where a meme card in chat leads.
export default async function Memes({
  searchParams,
}: PageProps<"/gallery/memes">) {
  const { m } = (await searchParams) as { m?: string }
  const actor = await requireActor("/gallery/memes")
  const { memes, nextOffset } = await runAction(listMemes, actor, {})
  return (
    <PortalShell
      layout="wide"
      page={galleryPage}
      nav={galleryNav}
      footer={false}
    >
      <MemeGrid
        memes={memes}
        offset={nextOffset}
        open={m && /^[0-9a-f-]{36}$/.test(m) ? m : null}
      />
    </PortalShell>
  )
}
