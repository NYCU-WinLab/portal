import { PortalShell } from "@/components/portal-shell"
import { requireActor } from "@/lib/auth/session"

import { StannyCall } from "./call"

export const dynamic = "force-dynamic"

const stannyPage = {
  label: "Stanny",
  href: "/stanny",
  tip: "實驗室語音助理",
}

// Opening the page and allowing the mic starts the call: no buttons.
export default async function StannyPage() {
  await requireActor("/stanny")
  return (
    <PortalShell page={stannyPage} layout="wide">
      <StannyCall />
    </PortalShell>
  )
}
