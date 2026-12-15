/** How the reader takes one member or agent out of a conversation, or
 * undefined when they may not (remove_channel_member says the same). */
export function removable(
  channel: {
    kind: "public" | "private" | "dm"
    group: string | null
    winlab: boolean
  },
  m: {
    id: string
    kind: string
    handle: string | null
    owner_id?: string | null
  },
  reader: { id: string; owner: boolean }
) {
  const dm = channel.kind === "dm"
  const own = m.kind === "agent" && m.owner_id === reader.id
  // The people of a project or the WinLab channel follow Keycloak.
  const synced = channel.group !== null || channel.winlab
  const may = own || (!dm && reader.owner && (m.kind === "agent" || !synced))
  if (!may || m.id === reader.id) return undefined
  return {
    member: m.kind === "agent" ? `@${m.handle}` : m.id,
    from: dm ? "這段私訊" : "頻道",
  }
}
