"use client"

import * as React from "react"

import { MapCard } from "@/components/map-card"
import {
  embedUrl,
  type MapLink,
  mapLinks,
  type MapPlace,
} from "@/lib/chat/map-links"

const apps = { google: "Google 地圖", apple: "Apple 地圖" }

/** The map links in a message, each as a map of its place. */
export function MessageMaps({ text }: { text: string }) {
  return mapLinks(text).map((link) => <LinkMap key={link.href} link={link} />)
}

function LinkMap({ link }: { link: MapLink }) {
  const { href, lookup } = link
  // Undefined until the portal answers; null when there is no place.
  const [found, setFound] = React.useState<MapPlace | null>()
  React.useEffect(() => {
    if (!lookup) return
    const left = new AbortController()
    fetch(`/api/chat/map?${new URLSearchParams({ url: href })}`, {
      signal: left.signal,
    })
      .then((answer) => (answer.ok ? answer.json() : { place: null }))
      .then(({ place }: { place: MapPlace | null }) => setFound(place))
      // No network or a broken answer: the link alone still opens the map.
      .catch(() => {
        if (!left.signal.aborted) setFound(null)
      })
    return () => left.abort()
  }, [href, lookup])
  const place = link.place ?? found
  const app = apps[link.provider]
  return (
    <MapCard
      label={place?.name ?? place?.query ?? app}
      href={href}
      app={app}
      src={place ? embedUrl(place) : undefined}
      loading={lookup && found === undefined}
    />
  )
}
