import { services } from "@/lib/services"

// The lab's document viewer opens these kinds from the cloud as the member:
// it links the cloud once, then imports the file by its cloud id with the
// member's own grant (issue 721) and shows it to read together.

const viewer = services.find((s) => s.key === "viewer")?.href
const KINDS = /\.(pdf|docx|pptx|xlsx|csv)$/i

/** Where a cloud file opens in the viewer, or null when it cannot. */
export function viewerLink(file: { id: string; name: string }) {
  if (!viewer || !KINDS.test(file.name)) return null
  return `${viewer}/import/cloud?${new URLSearchParams({ id: file.id })}`
}
