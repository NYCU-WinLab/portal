"use server"

import { revalidatePath } from "next/cache"

import { unlinkCloud } from "@/lib/actions/cloud"
import { errorMessage, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

export async function unlinkCloudAction(): Promise<{ error?: string }> {
  const actor = await requireActor("/cloud/nextcloud")
  try {
    await runAction(unlinkCloud, actor, {})
  } catch (error) {
    return { error: errorMessage(error) }
  }
  revalidatePath("/cloud/nextcloud")
  return {}
}
