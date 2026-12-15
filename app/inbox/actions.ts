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
  setInboxSettings,
  unblockInboxSender,
} from "@/lib/actions/inbox-safety"
import { markAnnouncementRead } from "@/lib/actions/bulletin"
import { addPushDevice, removePushDevice } from "@/lib/actions/push"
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
export const block = async (member: string) =>
  call(blockInboxSender, { member })
export const unblock = async (member: string) =>
  call(unblockInboxSender, { member })
// Messages and tasks are one kind of thing to a member: one setting
// writes both.
export const setMail = async (mode: string) =>
  call(setInboxSettings, { mail_messages: mode, mail_tasks: mode })

export const setPushPreview = async (on: boolean) =>
  call(setInboxSettings, { push_preview: on })
export const addDevice = async (input: {
  endpoint: string
  p256dh: string
  auth: string
  device: string
}) => call(addPushDevice, input)
export const removeDevice = async (input: { id?: string; endpoint?: string }) =>
  call(removePushDevice, input)

// An announcement on screen is read; like markRead, no revalidation.
export async function markNoticeRead(id: string) {
  const actor = await requireActor("/inbox")
  await runAction(markAnnouncementRead, actor, { id }).catch(() => {})
}
