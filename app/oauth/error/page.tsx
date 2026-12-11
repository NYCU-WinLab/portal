import Link from "next/link"

import { PortalShell } from "@/components/portal-shell"
import { StatusPage } from "@/components/status-page"
import { buttonVariants } from "@/components/ui/button"
import { logRefusal } from "@/lib/auth/mcp-oauth"

export const dynamic = "force-dynamic"

// Where Better Auth sends an error from its own endpoints (onAPIError in
// lib/auth), instead of the home page. The usual one is an MCP client still
// signing in the old way: connecting again now goes through /oauth/*.
export default async function OAuthError({
  searchParams,
}: PageProps<"/oauth/error">) {
  const { error } = await searchParams
  const code =
    typeof error === "string" && /^[a-z_]{1,64}$/.test(error) ? error : "error"
  logRefusal(`better auth: ${code}`, "page")
  return (
    <PortalShell layout="spotlight">
      <StatusPage
        title="登入沒有完成，請回到原本的應用程式重新連接"
        action={
          <Link href="/" className={buttonVariants({ variant: "outline" })}>
            回到首頁
          </Link>
        }
      />
    </PortalShell>
  )
}
