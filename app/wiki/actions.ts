"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { errorMessage, runAction } from "@/lib/actions/define"
import { saveWikiPage } from "@/lib/actions/wiki"
import { addWikiCategory } from "@/lib/actions/wiki-categories"
import { setMyWikiMention } from "@/lib/actions/wiki-links"
import { requireActor } from "@/lib/auth/session"

// The wiki's writes from the page: the same actions MCP runs.

export async function savePageAction(input: {
  path: string
  category: string
  title: string
  summary: string
  body: string
  reason: string
  baseRevision?: number
  memberId?: string | null
  happenedOn?: string | null
}): Promise<{ error?: string }> {
  const actor = await requireActor(`/wiki/${input.path}`)
  try {
    await runAction(saveWikiPage, actor, input as never)
  } catch (error) {
    return { error: errorMessage(error) }
  }
  revalidatePath("/wiki")
  redirect(`/wiki/${input.path}`)
}

export async function addCategoryAction(input: {
  slug: string
  title: string
  emoji: string
}): Promise<
  | {
      category: { slug: string; title: string; emoji: string }
      error?: undefined
    }
  | { error: string; category?: undefined }
> {
  const actor = await requireActor("/wiki/new")
  try {
    return { category: await runAction(addWikiCategory, actor, input) }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

export async function setMentionAction(
  path: string,
  hidden: boolean
): Promise<{ error?: string }> {
  const actor = await requireActor(`/wiki/${path}`)
  try {
    await runAction(setMyWikiMention, actor, { path, hidden })
  } catch (error) {
    return { error: errorMessage(error) }
  }
  revalidatePath(`/wiki/${path}`)
  return {}
}
