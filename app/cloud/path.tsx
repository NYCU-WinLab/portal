import * as React from "react"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"

import { Button } from "@/components/ui/button"

/** The way down to this folder: links, then where the member is. A phone
 * has room for the last one, and a way back that names where it goes. At the
 * top there is nothing above; the breadcrumb leads back to the places. */
export function Path({ trail }: { trail: { name: string; href: string }[] }) {
  const above = trail.slice(0, -1)
  const up = above.at(-1)
  return (
    <span className="flex min-w-0 items-center gap-2">
      {up && (
        <Button
          variant="ghost"
          aria-label={`回到${up.name}`}
          className="-ml-4 min-w-0 shrink font-normal text-muted-foreground md:hidden"
          render={<Link href={up.href} prefetch />}
        >
          <ArrowLeftIcon />
          <span className="max-w-28 truncate">{up.name}</span>
        </Button>
      )}
      {above.length > 3 && (
        <span className="text-muted-foreground max-md:hidden">… /</span>
      )}
      {above.slice(-3).map((t) => (
        <React.Fragment key={t.href}>
          <Link
            href={t.href}
            prefetch
            className="max-w-40 truncate font-normal text-muted-foreground transition-colors duration-state hover:text-foreground max-md:hidden"
          >
            {t.name}
          </Link>
          <span
            aria-hidden
            className="font-normal text-muted-foreground max-md:hidden"
          >
            /
          </span>
        </React.Fragment>
      ))}
      <span className="min-w-0 truncate">{trail.at(-1)!.name}</span>
    </span>
  )
}
