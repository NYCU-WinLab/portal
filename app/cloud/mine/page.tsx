import { requireActor } from "@/lib/auth/session"

import { Folder } from "../folder"

export const dynamic = "force-dynamic"

export default async function MinePage({
  searchParams,
}: {
  searchParams: Promise<{ share?: string }>
}) {
  const { share } = await searchParams
  return <Folder actor={await requireActor("/cloud/mine")} shareId={share} />
}
