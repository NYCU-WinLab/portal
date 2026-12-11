import { PortalShell } from "@/components/portal-shell"
import { StatusPage } from "@/components/status-page"
import { Button } from "@/components/ui/button"
import { destination, type Flight, unseal } from "@/lib/auth/mcp-oauth"

export const dynamic = "force-dynamic"

// Asked before Keycloak, for every MCP client the lab did not set up: the
// answer goes to /oauth/approve, which checks it came from this page.
export default async function McpConsent({
  searchParams,
}: PageProps<"/oauth/consent">) {
  const token = (await searchParams).t
  const flight = unseal<Flight>(
    "consent",
    typeof token === "string" ? token : null
  )
  if (!flight)
    return (
      <PortalShell layout="spotlight">
        <StatusPage title="授權連結已失效" />
      </PortalShell>
    )
  return (
    <PortalShell layout="spotlight">
      <StatusPage
        title={`允許 ${flight.n}（${destination(flight.r)}）以你的身分操作 Portal？`}
        action={
          <form
            method="post"
            action="/oauth/approve"
            className="flex flex-col items-center gap-6"
          >
            <div className="flex gap-3">
              <input type="hidden" name="t" value={token as string} />
              <Button type="submit" name="allow" value="no" variant="outline">
                拒絕
              </Button>
              <Button type="submit" name="allow" value="yes">
                允許
              </Button>
            </div>
          </form>
        }
      />
    </PortalShell>
  )
}
