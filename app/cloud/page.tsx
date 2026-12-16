import { redirect } from "next/navigation"

import { requireActor } from "@/lib/auth/session"
import { filesConfigured } from "@/lib/files"

import { Folder } from "./folder"

export const dynamic = "force-dynamic"

// On a phone this is the list of places; beside it on a wide screen, the
// member's own files.
export default async function CloudPage({
  searchParams,
}: {
  searchParams: Promise<{ path?: string; share?: string }>
}) {
  const { path, share } = await searchParams
  const actor = await requireActor("/cloud")
  // Addresses from when this page was Nextcloud's, and every one until the
  // file service is set up.
  if (path) redirect(`/cloud/nextcloud?path=${encodeURIComponent(path)}`)
  if (!filesConfigured()) redirect("/cloud/nextcloud")
  return <Folder actor={actor} shareId={share} view="channels" />
}
