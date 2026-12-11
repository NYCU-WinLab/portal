"use server"

import { revalidatePath } from "next/cache"

import { type Action, errorMessage, runAction } from "@/lib/actions/define"
import {
  archiveInboxItem,
  createTask,
  markInboxRead,
  replyInbox,
  sendMessage,
  updateTask,
} from "@/lib/actions/inbox"
import {
  pingInboxEvents,
  removeInboxWebhook,
  setInboxWebhook,
} from "@/lib/actions/inbox-events"
import {
  blockInboxSender,
  releaseInboxSend,
  setInboxSettings,
  unblockInboxSender,
} from "@/lib/actions/inbox-safety"
import { markAnnouncementRead } from "@/lib/actions/bulletin"
import { requireActor } from "@/lib/auth/session"

// The page's writes: the same actions MCP runs.

async function call<T>(action: Action, input: unknown) {
  const actor = await requireActor("/inbox")
  try {
    const result = (await runAction(action, actor, input)) as T
    revalidatePath("/inbox", "layout")
    return { result }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

export const send = async (input: unknown) =>
  call<{ thread_id: string }>(sendMessage, input)
export const reply = async (thread_id: string, body: string) =>
  call(replyInbox, { thread_id, body })
export const archive = async (thread_id: string, archived: boolean) =>
  call(archiveInboxItem, { thread_id, archived })
export const markUnread = async (thread_id: string) =>
  call(markInboxRead, { thread_id, unread: true })
export const assign = async (input: unknown) =>
  call<{ thread_id: string }>(createTask, input)
export const changeTask = async (input: unknown) => call(updateTask, input)

// Read as the member sees the thread: no revalidation, the page is already
// showing it, and a refresh here would only render it again.
export async function markRead(thread_id: string) {
  const actor = await requireActor("/inbox")
  await runAction(markInboxRead, actor, { thread_id }).catch(() => {})
}
export const saveWebhook = async (url: string, rotate_secret = false) =>
  call<{ url: string; secret: string }>(setInboxWebhook, { url, rotate_secret })
export const removeWebhook = async () => call(removeInboxWebhook, {})
export const pingEvents = async () => call(pingInboxEvents, {})
export const release = async (pending_id: string, approve: boolean) =>
  call(releaseInboxSend, { pending_id, approve })
export const setHold = async (hold_agent_sends: boolean) =>
  call(setInboxSettings, { hold_agent_sends })
export const block = async (member: string) =>
  call(blockInboxSender, { member })
export const unblock = async (member: string) =>
  call(unblockInboxSender, { member })
export const setMail = async (
  field: "mail_messages" | "mail_tasks",
  mode: string
) => call(setInboxSettings, { [field]: mode })

// An announcement on screen is read; like markRead, no revalidation.
export async function markNoticeRead(id: string) {
  const actor = await requireActor("/inbox")
  await runAction(markAnnouncementRead, actor, { id }).catch(() => {})
}
