import { redirect } from "next/navigation"

// The settings moved into the channel's side panel; old links land there.
export default async function ChannelSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  redirect(`/chat/${id}?settings=1`)
}
