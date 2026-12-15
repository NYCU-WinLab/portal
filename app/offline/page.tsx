import type { Metadata } from "next"

import { OfflineChat } from "./chat"

// What the service worker shows when a page cannot be reached. The HTML is
// the same for everyone and holds no data: the chat comes from this device's
// own store (lib/offline.ts). Not drawn at build time: app/forbidden.tsx brings
// the session code into every page, and a build has no secret for it.
export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "離線" }

export default function OfflinePage() {
  return <OfflineChat />
}
