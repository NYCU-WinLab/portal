import { z } from "zod"

import { requireActive } from "@/lib/actions/chat"
import { defineAction, Refusal } from "@/lib/actions/define"
import { mapLink } from "@/lib/chat/map-links"
import { findPlace } from "@/lib/maps"

// What a map link in a message does not say itself: the place behind a short
// link, and Google's id of one on Apple Maps. Nothing is kept: the reader's browser caches the answer.

export const getMapPlace = defineAction({
  name: "get_map_place",
  title: "查地圖連結的地點",
  description:
    "Returns the place a Google or Apple Maps share link points at, as coordinates or an address with its name, or null when it has no single place.",
  kind: "query",
  input: z.object({
    url: z
      .string()
      .max(5000)
      .describe("A map link, such as https://maps.app.goo.gl/..."),
  }),
  run: async (actor, { url }) => {
    await requireActive(actor)
    if (!mapLink(url)) throw new Refusal("這不是 Google 或 Apple 地圖的連結")
    return { place: await findPlace(url) }
  },
  mcpExcludedBecause:
    "It only draws the map under a chat message; an agent can open the link itself.",
})
