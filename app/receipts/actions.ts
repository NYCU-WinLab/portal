"use server"

import { revalidatePath } from "next/cache"

import { type Action, errorMessage, runAction } from "@/lib/actions/define"
import {
  deleteExpense,
  deleteReceipt,
  remindUploader,
  updateClaim,
  updateExpense,
  uploadReceipt,
} from "@/lib/actions/receipts"
import { requireActor } from "@/lib/auth/session"

// The page's writes: the same actions MCP runs, then a refresh of
// /receipts. Input is parsed by the action, as for MCP.

async function call(action: Action, input: unknown) {
  const actor = await requireActor("/receipts")
  try {
    await runAction(action, actor, input)
  } catch (error) {
    return { error: errorMessage(error) }
  }
  revalidatePath("/receipts")
  return {}
}

export const upload = async (input: unknown) => call(uploadReceipt, input)
export const editExpense = async (input: unknown) => call(updateExpense, input)
export const removeExpense = async (id: string) => call(deleteExpense, { id })
export const remind = async (input: unknown) => call(remindUploader, input)
export const editClaim = async (input: unknown) => call(updateClaim, input)
export const removeFile = async (id: string) => call(deleteReceipt, { id })
