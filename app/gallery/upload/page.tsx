import { PortalShell } from "@/components/portal-shell"
import { requireActor } from "@/lib/auth/session"

import { galleryNav, galleryPage } from "@/app/gallery/nav"
import { UploadForm } from "@/app/gallery/upload-form"

export const dynamic = "force-dynamic"

// Upload on its own page, centred: pick files, name them, send.
export default async function UploadPage() {
  await requireActor("/gallery/upload")
  return (
    <PortalShell
      layout="spotlight"
      page={galleryPage}
      nav={galleryNav}
      footer={false}
    >
      <UploadForm />
    </PortalShell>
  )
}
