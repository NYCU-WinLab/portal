// The site's own address, apart from the auth instance so a module can read
// it without starting Better Auth.

// Required at run time. next build imports this module to collect routes,
// so only that phase gets a placeholder.
const url =
  process.env.BETTER_AUTH_URL ??
  (process.env.NEXT_PHASE === "phase-production-build"
    ? "http://localhost:3000"
    : undefined)
if (!url) throw new Error("BETTER_AUTH_URL is not set")

export const baseURL: string = url

/** The MCP endpoint, as clients request it and tokens carry it in aud. */
export const mcpResource = new URL("/mcp", baseURL).toString()
