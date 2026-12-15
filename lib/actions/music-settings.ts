// A member's own music preferences, read and set only for the caller.
import { eq, sql } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { musicMemberSettings } from "@/lib/db/schema"

export const getMusicSettings = defineAction({
  name: "get_music_settings",
  title: "音樂設定",
  description:
    "The caller's own music settings: showEverywhere says whether the player bar shows on every portal page (default false). Always about the caller; no one else's settings can be read.",
  kind: "query",
  input: z.object({}),
  run: async (actor) => {
    const [row] = await db
      .select({ showEverywhere: musicMemberSettings.showEverywhere })
      .from(musicMemberSettings)
      .where(eq(musicMemberSettings.userId, actor.userId))
    return { showEverywhere: row?.showEverywhere ?? false }
  },
})

export const setMusicSettings = defineAction({
  name: "set_music_settings",
  title: "設定音樂",
  description:
    "Set the caller's own music settings: showEverywhere shows the player bar on every portal page (true) or only on the music pages (false). Setting the same value again changes nothing.",
  kind: "mutation",
  idempotent: true,
  // Only the member sees their own setting; announcing it would refresh
  // every open page in the lab.
  quiet: true,
  input: z.object({ showEverywhere: z.boolean() }),
  run: async (actor, { showEverywhere }) => {
    await db
      .insert(musicMemberSettings)
      .values({ userId: actor.userId, showEverywhere })
      .onConflictDoUpdate({
        target: musicMemberSettings.userId,
        set: { showEverywhere, updatedAt: sql`now()` },
      })
    return { showEverywhere }
  },
})
