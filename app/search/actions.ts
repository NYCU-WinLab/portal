"use server"

import { errorMessage, runAction } from "@/lib/actions/define"
import { openDoor } from "@/lib/actions/door"
import { search } from "@/lib/actions/search"
import { requireActor } from "@/lib/auth/session"

export type SearchResult = Awaited<ReturnType<typeof search.run>>

// The palette's reads and its one run-in-place action: the same actions
// MCP runs, as the member.
export async function searchAction(query: string): Promise<SearchResult> {
  const actor = await requireActor("/")
  return runAction(search, actor, { query, limit: 6 })
}

export async function runInPlace(name: string): Promise<{ error?: string }> {
  const actor = await requireActor("/")
  try {
    if (name === "open_door") await runAction(openDoor, actor, {})
    else return { error: "這個動作不能直接執行" }
  } catch (error) {
    return { error: errorMessage(error) }
  }
  return {}
}
