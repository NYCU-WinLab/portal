"use server"

import { revalidatePath } from "next/cache"

import { errorMessage, runAction } from "@/lib/actions/define"
import {
  createDrivePassword,
  revokeDrivePassword,
} from "@/lib/actions/files-drive"
import { requireActor } from "@/lib/auth/session"

// The page's writes: the same actions as everywhere (creation is page
// only), plus a refresh of /cloud/drive.

export async function createDrivePasswordAction(
  name: string
): Promise<{ error?: string; password?: string }> {
  const actor = await requireActor("/cloud/drive")
  try {
    const { password } = await runAction(createDrivePassword, actor, { name })
    revalidatePath("/cloud/drive")
    return { password }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

export async function revokeDrivePasswordAction(
  id: string
): Promise<{ error?: string }> {
  const actor = await requireActor("/cloud/drive")
  try {
    await runAction(revokeDrivePassword, actor, { id })
  } catch (error) {
    return { error: errorMessage(error) }
  }
  revalidatePath("/cloud/drive")
  return {}
}
