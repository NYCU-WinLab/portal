"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { MenuIcon } from "lucide-react"
import { CountBadge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"

// Every corner item has a tip, required so none is forgotten. It says what
// the label leaves out (where a link goes, what a page holds, whose account
// it is); it never repeats the label.
type Crumb = { label: string; href: string; tip: string }
// current overrides the match on the path, for pages told apart by a query
// (/?show=mine), which the shell cannot read without a Suspense boundary.
// A link that stands for a group of pages names the others in also, so it
// stays current on each of them. A link that is news for a while (a recap
// of the year) sets tone primary: bold, in the primary color.
type NavItem = {
  label: string
  href: string
  tip: string
  current?: boolean
  also?: string[]
  tone?: "primary"
}
// Signed in, the account can open a menu instead of a page: the member's
// name, then items such as sign out (DropdownMenuItem children).
type AccountMenu = { label: string; tip: string; menu: React.ReactNode }
// The build running: the short commit, the build time and the CD run.
type Build = { sha?: string; time?: string; url?: string }

// The copyright year, read once when the module loads. Reading the clock
// while rendering fails the prerender of an app with cacheComponents on (the
// create-next-app default since 16.5). A prerendered page keeps its build
// year until the next build; suppressHydrationWarning on the span covers a
// page built in one year and opened in the next.
const COPYRIGHT_YEAR = new Date().getFullYear()

// The chrome of every WinLab app is its four corners. By default each corner
// has one job, filled from the props below; an app that needs something else
// in a corner passes it in `corners`, built from CornerLink and CornerTip so
// it keeps the corner's look.
//   top left     where you are: breadcrumb back to the lab and the app
//   top right    where you can go: this app's pages, then its actions (such
//                as search or upload, opening over any page), then the account
//                (sign in when signed out, the member's name when signed in),
//                then a notice: a count right of the name, such as unread
//                messages, linking to the first of them, shown only above 0.
//                Below md two or more pages fold into one menu button; one
//                page stays a link; the actions and the account stay.
//   bottom left  which build: the commit this build came from
//   bottom right the copyright year; the tip names the owner
// Every item can carry a tip, opening toward the page and lined up with the
// corner's outer edge so it never leaves the viewport.
// Three page layouts:
//   column     read top to bottom: home, lists, tables, long forms
//   spotlight  one thing, centered between the corners: a detail, sign-in,
//              a result, an empty state; taller content scrolls as a column
//   wide       a grid that needs every pixel, such as a two-week timetable:
//              the full width between the corners' outer edges
//   fill       an app that is one screen, such as chat: the full width and
//              the full height under the top corners; the page does not
//              scroll (its panes do) and the bottom corners give way to the
//              app's own bar. It ends at the window's edge: what is at the
//              bottom of a pane brings its own space (pb-edge). A line under
//              the top corners, edge to edge, is where the lines between
//              its panes start
// A dock is a bar that stays at the bottom in any layout, such as a music
// player (player-bar): floating over the page on a phone, and from md up a
// footer over the full width of the window. It takes the bottom corners'
// place, every layout ends above it, and pb-edge grows by its height (--dock
// in the base), so a composer or the end of a pane is never under it. From
// md up the panes of fill end at the footer itself, so there pb-edge is the
// plain space again.
function AppShell({
  breadcrumb = [],
  nav = [],
  actions,
  account,
  notice,
  layout = "column",
  footer = true,
  corners,
  build,
  dock,
  children,
}: {
  breadcrumb?: Crumb[]
  nav?: NavItem[]
  /** After the pages in the top right: buttons that work on any page, built
   * from cornerLinkClassName. */
  actions?: React.ReactNode
  /** Last in the top right: { label, href: "/sign-in" } signed out;
   * signed in, the member's name linking to their page, or opening `menu`. */
  account?: NavItem | AccountMenu
  /** Right of the account: a count (unread messages) linking to the first
   * of them; nothing at 0. label is read out with the count. */
  notice?: { count: number; href: string; label: string }
  /** A corner set to false stays empty; with both bottom corners false
   * the bottom edge has no band either, for an app whose own bar owns it. */
  corners?: Partial<
    Record<
      "topLeft" | "topRight" | "bottomLeft" | "bottomRight",
      React.ReactNode
    >
  >
  layout?: "column" | "spotlight" | "wide" | "fill"
  /** False leaves out both bottom corners, their band and the room kept for
   * them, so the page runs to the bottom edge of the window: a photo wall. */
  footer?: boolean
  /** The build running, read on the server at run time (see BuildVersion).
   * Without it the corner falls back to NEXT_PUBLIC_BUILD_*. */
  build?: Build
  /** A bar at the bottom of the page: one row of 48px, such as player-bar.
   * Leave it out while it has nothing to show; its room goes too. */
  dock?: React.ReactNode
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const matches = (href: string) =>
    href === "/"
      ? pathname === "/"
      : pathname === href || pathname.startsWith(`${href}/`)
  // Of nav links that nest (/meetings, /meetings/papers), only the deepest
  // match is the current page.
  const depth = (item: NavItem) =>
    Math.max(
      -1,
      ...[item.href, ...(item.also ?? [])].filter(matches).map((h) => h.length)
    )
  const navCurrent = nav
    .filter((item) => depth(item) >= 0)
    .sort((a, b) => depth(b) - depth(a))[0]?.href
  const isCurrent = (href: string) =>
    nav.some((item) => item.href === href) ? href === navCurrent : matches(href)

  const fill = layout === "fill"
  // A dock takes the bottom corners' place and the band stays behind it.
  const corner = footer && !fill && !dock
  const showBottomLeft = corner && corners?.bottomLeft !== false
  const showBottomRight = corner && corners?.bottomRight !== false
  const bottomOff = !dock && !showBottomLeft && !showBottomRight
  const end = corner ? "pb-24" : "pb-edge"

  return (
    <TooltipProvider>
      {/* Content scrolling under the corners fades into frosted glass. The
        band stays solid behind the corner text and fades only past it, so
        a field scrolling under the footer never shows through the words. The
        bands carry the page's color: iOS Safari tints its own bars from a
        fixed element at the screen's edge, and a transparent one turns
        them black. */}
      <div
        aria-hidden
        data-slot="app-shell-top"
        className={cn(
          "pointer-events-none fixed inset-x-0 top-0 z-40 bg-background",
          // Nothing scrolls under the corners of fill, so its band is plain
          // and ends in a line, as far below the corners' text as the
          // window's edge is above it.
          fill
            ? "h-14 border-b border-border"
            : "h-16 mask-b-from-80% backdrop-blur-md"
        )}
      />
      {!bottomOff && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 h-16 bg-background mask-t-from-80% backdrop-blur-md"
        />
      )}

      <header
        data-slot="corner-top-left"
        className="fixed top-4 left-4 z-50 flex items-center gap-4"
      >
        {corners?.topLeft ?? (
          <nav aria-label="位置" className="flex items-center gap-2">
            {breadcrumb.map((crumb, index) => {
              const last = index === breadcrumb.length - 1
              return (
                <React.Fragment key={crumb.href}>
                  {index > 0 && (
                    <span aria-hidden className="text-muted-foreground">
                      /
                    </span>
                  )}
                  <CornerTip tip={crumb.tip} corner="top-left">
                    <Link
                      href={crumb.href}
                      prefetch
                      aria-current={last ? "page" : undefined}
                      className={cn(
                        cornerLinkClassName,
                        last && "text-foreground"
                      )}
                    >
                      {crumb.label}
                    </Link>
                  </CornerTip>
                </React.Fragment>
              )
            })}
          </nav>
        )}
      </header>

      <div className="fixed top-4 right-4 z-50 flex items-center gap-4">
        {corners?.topRight ?? (
          <>
            {nav.length > 0 && <PageNav nav={nav} isCurrent={isCurrent} />}
            {actions}
            {account && <Account account={account} isCurrent={isCurrent} />}
            {notice && notice.count > 0 && <Notice {...notice} />}
          </>
        )}
      </div>

      {showBottomLeft && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-4">
          {corners?.bottomLeft ?? <BuildVersion build={build} />}
        </div>
      )}

      {showBottomRight && (
        <div
          data-slot="corner-bottom-right"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-4"
        >
          {corners?.bottomRight ?? (
            <CornerTip tip="NYCU WinLab" corner="bottom-right">
              <span
                tabIndex={0}
                className={cn(cornerLinkClassName, "cursor-default")}
                suppressHydrationWarning
              >
                © {COPYRIGHT_YEAR}
              </span>
            </CornerTip>
          )}
        </div>
      )}

      {dock && (
        <div
          data-slot="app-shell-dock"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-50 px-4 pb-edge *:pointer-events-auto md:bg-background md:px-0 md:pb-safe"
        >
          {dock}
        </div>
      )}

      {fill ? (
        <main
          data-slot="app-shell-fill"
          className="flex h-svh w-full flex-col px-4 pt-14 md:pb-(--dock,0px)"
        >
          {children}
        </main>
      ) : layout === "spotlight" ? (
        <main className="flex min-h-svh w-full items-center justify-center px-6 py-24">
          <div className="w-full max-w-2xl">{children}</div>
        </main>
      ) : layout === "wide" ? (
        <main className={cn("w-full px-4 pt-24", end)}>{children}</main>
      ) : (
        <main className={cn("mx-auto w-full max-w-4xl px-6 pt-24", end)}>
          {children}
        </main>
      )}
    </TooltipProvider>
  )
}

// A count beside the name: a link to what it counts, read out as
// "<count> <label>". 99+ past two digits.
function Notice({
  count,
  href,
  label,
}: {
  count: number
  href: string
  label: string
}) {
  return (
    <CountBadge
      count={count}
      render={
        <Link
          href={href}
          data-slot="app-shell-notice"
          aria-label={`${count} ${label}`}
        />
      }
      className="outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:-m-2 pointer-coarse:box-content pointer-coarse:border-8 pointer-coarse:border-transparent pointer-coarse:bg-clip-padding"
    />
  )
}

// Wide screens list the pages; narrow ones fold two or more into a menu of
// the same links, so an app with five pages still fits beside the
// breadcrumb. One page needs no menu: it stays a link.
function PageNav({
  nav,
  isCurrent,
}: {
  nav: NavItem[]
  isCurrent: (href: string) => boolean
}) {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <nav
        aria-label="頁面"
        className={cn(
          "items-center gap-4",
          nav.length > 1 ? "hidden md:flex" : "flex"
        )}
      >
        {nav.map((item) => (
          <CornerTip key={item.href} tip={item.tip} corner="top-right">
            <Link
              href={item.href}
              // Pages are per member and dynamic, so Next only prefetches
              // them when asked; then switching between them needs no
              // round trip.
              prefetch={!item.tone}
              aria-current={
                (item.current ?? isCurrent(item.href)) ? "page" : undefined
              }
              className={cn(
                cornerLinkClassName,
                (item.current ?? isCurrent(item.href)) && "text-foreground",
                item.tone === "primary" &&
                  "font-semibold text-primary hover:text-primary"
              )}
            >
              {item.label}
            </Link>
          </CornerTip>
        ))}
      </nav>
      {nav.length > 1 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            aria-label="頁面選單"
            className={cn(cornerLinkClassName, "cursor-pointer md:hidden")}
          >
            <MenuIcon className="size-5" />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-56 p-1">
            <nav aria-label="頁面" className="flex flex-col">
              {nav.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={
                    (item.current ?? isCurrent(item.href)) ? "page" : undefined
                  }
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex h-10 items-center rounded-control px-3 text-muted-foreground transition-colors duration-state outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted",
                    (item.current ?? isCurrent(item.href)) && "text-foreground",
                    item.tone === "primary" && "font-semibold text-primary"
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </PopoverContent>
        </Popover>
      )}
    </>
  )
}

// The account is a link (sign in, or the member's page) or a menu under the
// member's name. It is never prefetched: /sign-in can start a sign-in.
function Account({
  account,
  isCurrent,
}: {
  account: NavItem | AccountMenu
  isCurrent: (href: string) => boolean
}) {
  if ("menu" in account) {
    return (
      <DropdownMenu>
        <CornerTip tip={account.tip} corner="top-right">
          <DropdownMenuTrigger
            className={cn(cornerLinkClassName, "max-w-40 cursor-pointer")}
          >
            <span className="truncate">{account.label}</span>
          </DropdownMenuTrigger>
        </CornerTip>
        <DropdownMenuContent align="end">{account.menu}</DropdownMenuContent>
      </DropdownMenu>
    )
  }
  return (
    <CornerTip tip={account.tip} corner="top-right">
      <Link
        href={account.href}
        prefetch={false}
        aria-current={isCurrent(account.href) ? "page" : undefined}
        className={cn(
          cornerLinkClassName,
          isCurrent(account.href) && "text-foreground"
        )}
      >
        {account.label}
      </Link>
    </CornerTip>
  )
}

type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right"

function CornerTip({
  tip,
  corner,
  children,
}: {
  tip?: string
  corner: Corner
  children: React.ReactElement
}) {
  if (!tip) return children
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent
        side={corner.startsWith("top") ? "bottom" : "top"}
        align={corner.endsWith("left") ? "start" : "end"}
      >
        {tip}
      </TooltipContent>
    </Tooltip>
  )
}

// The look of a corner item, for custom corner content that is not a link.
const cornerLinkClassName =
  "relative inline-flex h-6 items-center text-muted-foreground transition-colors duration-state outline-none after:absolute after:-inset-2 hover:text-foreground focus-visible:text-foreground"

// Which build is running: the short commit, linking to the CD run that built
// it, with the build time as its tip. CI builds the image on the pull
// request and merging only retags it, so the commit is not known at build
// time: a server app reads it at run time and passes `build`. A static site
// builds with NEXT_PUBLIC_BUILD_* instead. Without a commit (local dev) the
// corner says "dev".
function BuildVersion({ build }: { build?: Build }) {
  const sha = build?.sha ?? process.env.NEXT_PUBLIC_BUILD_SHA
  const time = build?.time ?? process.env.NEXT_PUBLIC_BUILD_TIME
  const url = build?.url ?? process.env.NEXT_PUBLIC_BUILD_URL
  if (!sha) {
    return <span className={cornerLinkClassName}>dev</span>
  }
  const label = <span className="font-mono">{sha}</span>
  return (
    <CornerTip tip={time ? `建置於 ${time}` : undefined} corner="bottom-left">
      {url ? (
        <a href={url} className={cornerLinkClassName}>
          {label}
        </a>
      ) : (
        <span
          tabIndex={0}
          className={cn(cornerLinkClassName, "cursor-default")}
        >
          {label}
        </span>
      )}
    </CornerTip>
  )
}

// A link styled for a corner, for custom corner content.
function CornerLink({
  className,
  ...props
}: React.ComponentProps<typeof Link>) {
  return <Link className={cn(cornerLinkClassName, className)} {...props} />
}

export type { Build }
export { AppShell, BuildVersion, CornerLink, CornerTip, cornerLinkClassName }
