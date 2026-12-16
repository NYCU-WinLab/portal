import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // No cacheComponents: every page reads the session, so nothing here
  // prerenders, and the model would only ask for Suspense around each read.
  output: "standalone",
  // Only the image build sets it: ci typechecks the same files beside it,
  // and no image is promoted unless that passed.
  typescript: { ignoreBuildErrors: process.env.SKIP_TYPECHECK === "1" },
  // Trip files (up to 10 MB) and menu photos reach the server as base64 in
  // a server action, a third larger than the file. The proxy has its own
  // limit and cuts what is over it (issue 656), so it must not be lower.
  // authInterrupts: forbidden() renders app/forbidden.tsx with a 403.
  experimental: {
    serverActions: { bodySizeLimit: "15mb" },
    proxyClientMaxBodySize: "15mb",
    authInterrupts: true,
  },
  // Rooms became part of Meetings; /rooms/join/<id> stays, it is in invites.
  // Door tokens became API keys. Music's pages became sections of one page.
  async redirects() {
    return [
      { source: "/door/tokens", destination: "/api-keys", permanent: true },
      { source: "/rooms", destination: "/meetings", permanent: true },
      ...["queue", "liked", "playlists", "played"].map((section) => ({
        source: `/music/${section}`,
        destination: `/music?open=${section}#${section}`,
        permanent: true,
      })),
      { source: "/rooms/series", destination: "/meetings", permanent: true },
    ]
  },
  // No page is meant to be framed: the consent pages above all.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      // The service worker is checked on every visit, so a deploy's new one
      // takes over at once (issue 518).
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      // Chat files come from members and agents (issue 519): one that
      // opens in a tab runs nothing and loads nothing.
      {
        source: "/chat/files/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        ],
      },
      // Stanny draws what a model wrote: whatever slips past the cleaning
      // still loads nothing from elsewhere.
      {
        source: "/stanny",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "frame-ancestors 'none'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; object-src 'none'",
          },
        ],
      },
    ]
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
}

export default nextConfig
// 2 ci/host-builder
// 3 ci/host-builder
