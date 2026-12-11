"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"

import { errorMessage, runAction } from "@/lib/actions/define"
import { saveWikiPage, verifyWikiPage } from "@/lib/actions/wiki"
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
  verified: boolean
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

export async function verifyPageAction(
  path: string
): Promise<{ error?: string }> {
  const actor = await requireActor(`/wiki/${path}`)
  try {
    await runAction(verifyWikiPage, actor, { path })
  } catch (error) {
    return { error: errorMessage(error) }
  }
  revalidatePath(`/wiki/${path}`)
  return {}
}
