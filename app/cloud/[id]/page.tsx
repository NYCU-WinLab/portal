import { requireActor } from "@/lib/auth/session"

import { Folder } from "../folder"

export const dynamic = "force-dynamic"

export default async function FolderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ share?: string }>
}) {
  const [{ id }, { share }] = await Promise.all([params, searchParams])
  const actor = await requireActor(`/cloud/${id}`)
  return <Folder actor={actor} id={id} shareId={share} />
}
