import Link from "next/link"

import { EmptyState } from "@/components/empty-state"
import { PortalShell } from "@/components/portal-shell"
import { runAction } from "@/lib/actions/define"
import { listPhotoPeople } from "@/lib/actions/gallery-faces"
import { listPhotos } from "@/lib/actions/gallery"
import { requireActor } from "@/lib/auth/session"

import { galleryNav, galleryPage } from "@/app/gallery/nav"

import { PhotoWall } from "./photo-wall"

export const dynamic = "force-dynamic"

type Search = {
  mine?: string
  person?: string
}

// The wall and nothing above it. A person (?person=) or your own uploads
// (?mine) open it filtered; then one line says so.
export default async function Wall({ searchParams }: PageProps<"/gallery">) {
  const search = (await searchParams) as Search
  // A mangled link shows the whole wall instead of failing.
  if (search.person && !/^[0-9a-f-]{36}$/.test(search.person))
    search.person = undefined
  const actor = await requireActor("/gallery")
  const filters = {
    uploaderId: search.mine ? actor.userId : undefined,
    memberId: search.person || undefined,
  }
  const [{ photos, nextOffset }, people] = await Promise.all([
    runAction(listPhotos, actor, filters),
    search.person ? runAction(listPhotoPeople, actor, {}) : [],
  ])
  const person = people.find((p) => p.memberId === search.person)
  const filter = search.person
    ? (person?.name ?? "人物")
    : search.mine
      ? "我上傳的"
      : null

  return (
    <PortalShell
      layout="wide"
      page={galleryPage}
      nav={galleryNav}
      footer={false}
    >
      <div className="flex flex-col gap-8">
        {filter && (
          <div className="flex items-center gap-4">
            <h1 className="text-title font-medium">{filter}</h1>
            <Link
              href="/gallery"
              className="text-muted-foreground hover:text-foreground"
            >
              清除
            </Link>
          </div>
        )}
        {photos.length === 0 ? (
          <EmptyState noun="照片" />
        ) : (
          <PhotoWall
            key={JSON.stringify(filters)}
            photos={photos}
            filters={filters}
            offset={nextOffset}
          />
        )}
      </div>
    </PortalShell>
  )
}
