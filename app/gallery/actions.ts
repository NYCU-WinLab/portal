"use server"

import type { z } from "zod"

import { type Action, errorMessage, runAction } from "@/lib/actions/define"
import {
  deletePhoto,
  listPhotos,
  setPhotoReaction,
  updatePhoto,
} from "@/lib/actions/gallery"
import { labelFaces } from "@/lib/actions/gallery-faces"
import {
  addMeme,
  deleteMeme,
  getMeme,
  listMemes,
  updateMeme,
} from "@/lib/actions/gallery-memes"
import {
  listPhotoLabelRevisions,
  restorePhotoLabels,
  updatePhotoLabels,
} from "@/lib/actions/gallery-labels"
import { requireActor } from "@/lib/auth/session"

// Every page's writes, one wrapper each. A failure comes back as { error }
// for a toast; success returns the action's result. Open pages refresh
// through LiveRefresh, so nothing here revalidates.
async function call<Input extends z.ZodObject, Output>(
  action: Action<Input, Output>,
  input: unknown
): Promise<
  { data: Output; error?: undefined } | { error: string; data?: undefined }
> {
  const actor = await requireActor()
  try {
    return { data: await runAction(action, actor, input) }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

export const loadPhotos = async (input: unknown) => call(listPhotos, input)
export const savePhoto = async (input: unknown) => call(updatePhoto, input)
export const removePhoto = async (input: unknown) => call(deletePhoto, input)
export const react = async (input: unknown) => call(setPhotoReaction, input)

export const nameFaces = async (input: unknown) => call(labelFaces, input)

export const saveLabels = async (input: unknown) =>
  call(updatePhotoLabels, input)
export const labelHistory = async (input: unknown) =>
  call(listPhotoLabelRevisions, input)
export const restoreLabels = async (input: unknown) =>
  call(restorePhotoLabels, input)

export const loadMemes = async (input: unknown) => call(listMemes, input)
export const editMeme = async (input: unknown) => call(updateMeme, input)
export const removeMeme = async (input: unknown) => call(deleteMeme, input)
/** The add form's file, as add_meme takes it. */
export async function saveMeme(data: FormData) {
  const file = data.get("file")
  if (!(file instanceof File) || file.size === 0) return { error: "要選檔案" }
  return call(addMeme, {
    name: data.get("name") || file.name.replace(/\.[^.]+$/, ""),
    source_url: data.get("source_url") || undefined,
    base64: Buffer.from(await file.arrayBuffer()).toString("base64"),
  })
}
export const loadMeme = async (input: unknown) => call(getMeme, input)
