"use server"

import { revalidatePath } from "next/cache"
import type { z } from "zod"

import {
  acceptLabApplication,
  createLabApplicationInvite,
  rejectLabApplication,
  requestLabApplicationChanges,
  retryLabApplicationProvisioning,
  revokeLabApplicationInvite,
  setApplicationMailGroup,
  setApplicationNotifiee,
  setApplySiteUrl,
  updateLabApplication,
} from "@/lib/actions/applications"
import { type Action, errorMessage, runAction } from "@/lib/actions/define"
import { refusalText } from "@/lib/applications/review-display"
import { requireActor } from "@/lib/auth/session"

const REVIEW = "/applications"
const SETTINGS = "/applications/settings"
const INVITES = "/applications/invites"

// Returns { error } in Chinese instead of throwing, so a dialog stays open
// with the input kept; an application refusal (a stale version, a taken
// username) is put in the processor's words.
async function attempt<I extends z.ZodObject, O>(
  path: string,
  action: Action<I, O>,
  input: unknown
): Promise<{ error?: string }> {
  const actor = await requireActor(path)
  try {
    await runAction(action, actor, input)
  } catch (error) {
    return { error: refusalText(error) ?? errorMessage(error) }
  }
  revalidatePath(path)
  return {}
}

export const updateApplication = async (input: unknown) =>
  attempt(REVIEW, updateLabApplication, input)
export const requestChanges = async (input: unknown) =>
  attempt(REVIEW, requestLabApplicationChanges, input)
export const acceptApplication = async (input: unknown) =>
  attempt(REVIEW, acceptLabApplication, input)
export const retryProvisioning = async (input: unknown) =>
  attempt(REVIEW, retryLabApplicationProvisioning, input)
export const rejectApplication = async (input: unknown) =>
  attempt(REVIEW, rejectLabApplication, input)
export const setNotifiee = async (input: unknown) =>
  attempt(SETTINGS, setApplicationNotifiee, input)
export const setMailGroup = async (input: unknown) =>
  attempt(SETTINGS, setApplicationMailGroup, input)
export const saveApplySiteUrl = async (input: unknown) =>
  attempt(SETTINGS, setApplySiteUrl, input)

// The link comes back once, in this answer; the portal keeps only a hash.
export async function createInvite(
  input: unknown
): Promise<{ error?: string; link?: string; expiresAt?: string }> {
  const actor = await requireActor(INVITES)
  try {
    const { link, expiresAt } = await runAction(
      createLabApplicationInvite,
      actor,
      input
    )
    revalidatePath(INVITES)
    return { link, expiresAt }
  } catch (error) {
    return { error: refusalText(error) ?? errorMessage(error) }
  }
}
export const revokeInvite = async (input: unknown) =>
  attempt(INVITES, revokeLabApplicationInvite, input)
