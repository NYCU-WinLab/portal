import { InstallHint } from "@/components/install-hint"
import { LaunchTiming } from "@/components/launch-timing"
import { LiveRefresh } from "@/components/live-refresh"
import { LiveShell } from "@/components/live-shell"
import { OfflineSync } from "@/components/offline-sync"
import { SearchPalette } from "@/components/search-palette"
import { ServiceWorker } from "@/components/service-worker"
import { readUnread } from "@/components/unread-action"
import { adminAppsOf, type Gated, visibleTo } from "@/lib/actions/authz"
import { type Actor, runAction } from "@/lib/actions/define"
import { listPlayed, listQueue, nowPlaying } from "@/lib/actions/music"
import { getMusicSettings } from "@/lib/actions/music-settings"
import { ListeningEngine } from "@/app/music/local-listening"
import { MusicDock } from "@/app/music/player-dock"
import { getSession } from "@/lib/auth/session"

// The build in the bottom left. The deploy sets PORTAL_VERSION (sha-<commit>)
// in .env, which web reads; the image carries when and where it was built.
export const runningBuild = () => {
  const sha = process.env.PORTAL_VERSION?.match(/^sha-([0-9a-f]{7,})$/)?.[1]
  return sha
    ? { sha, time: process.env.BUILD_TIME, url: process.env.BUILD_URL }
    : undefined
}

/** Songs each way the bar knows, so skipping and going back show the right
 * one before the server answers. */
const UPCOMING = 10
const PLAYED = 10

// The lab's player bar: on every music page, and on every other page for a
// member who turned that on. No bar while nothing plays, or when the player
// cannot be read. Listening on this device waits for the next song without it.
async function musicPlayer(actor: Actor, page?: Crumb) {
  const music = page?.href === "/music"
  if (!music) {
    // A failed read hides the bar; it must not break every page.
    const settings = await runAction(getMusicSettings, actor, {}).catch(
      () => null
    )
    if (!settings?.showEverywhere) return null
  }
  const [playing, queue, played, settings] = await Promise.all([
    runAction(nowPlaying, actor, {}),
    runAction(listQueue, actor, {}),
    runAction(listPlayed, actor, { limit: PLAYED }),
    music ? runAction(getMusicSettings, actor, {}) : { showEverywhere: true },
  ]).catch(() => [null, null, null, null] as const)
  if (!playing || !queue || !played || !settings) return null
  const snapshot = {
    playing,
    upcoming: queue.items.slice(0, UPCOMING),
    played: played.items,
  }
  return {
    listening: <ListeningEngine snapshot={snapshot} />,
    dock: playing.current && (
      <MusicDock snapshot={snapshot} everywhere={settings.showEverywhere} />
    ),
  }
}

// The portal's corners: the lab in the breadcrumb, the app's pages in the
// top right. The account (sign in, or the member's name) shows only on pages
// outside an app, such as the portal home; inside an app the top right is
// the app's own pages. A nav item with admin shows only to that app's
// admins.
type Crumb = { label: string; href: string; tip: string }

export async function PortalShell({
  page,
  trail = [],
  nav,
  layout,
  footer,
  children,
}: {
  page?: Crumb
  /** Crumbs after the app's, for a page inside it (a channel, a thread). */
  trail?: Crumb[]
  nav?: ({
    label: string
    href: string
    tip: string
    also?: string[]
    tone?: "primary"
  } & Gated)[]
  layout?: "column" | "spotlight" | "wide" | "fill"
  /** False leaves out the build and the copyright, so the page runs to the
   * bottom edge of the window, such as the photo wall. */
  footer?: boolean
  children: React.ReactNode
}) {
  const gated = nav?.some((item) => item.admin)
  const session = await getSession()
  const shown =
    nav && gated
      ? visibleTo(
          session
            ? await adminAppsOf({ userId: session.user.id, via: "web" })
            : new Set(),
          nav
        )
      : nav
  // The unread chat count beside the name, on every page (in chat too).
  const unread = session ? await readUnread() : null
  const player = session
    ? await musicPlayer({ userId: session.user.id, via: "web" }, page)
    : null
  return (
    <LiveShell
      unread={unread}
      session={session?.session.id ?? null}
      layout={layout}
      build={runningBuild()}
      footer={footer}
      dock={player?.dock}
      breadcrumb={[
        { label: "WinLab", href: "/", tip: "所有服務" },
        ...(page ? [page] : []),
        ...trail,
      ]}
      nav={shown?.map(({ label, href, tip, also, tone }) => ({
        label,
        href,
        tip,
        also,
        tone,
      }))}
      account={
        page
          ? undefined
          : session
            ? {
                label: session.user.name,
                href: "/profile",
                tip: session.user.email,
              }
            : { label: "登入", href: "/sign-in", tip: "auth.winlab.tw" }
      }
    >
      {session && <LiveRefresh />}
      {session && <LaunchTiming />}
      {session && <SearchPalette />}
      {session && <OfflineSync userId={session.user.id} />}
      {session && <ServiceWorker userId={session.user.id} />}
      {session && <InstallHint />}
      {player?.listening}
      {children}
    </LiveShell>
  )
}
