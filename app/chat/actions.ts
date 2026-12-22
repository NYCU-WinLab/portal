"use server"

import { revalidatePath } from "next/cache"

import { removeAgentAvatar, setAgentAvatar } from "@/lib/actions/agent-avatars"
import { setAgentNoticeSettings } from "@/lib/actions/agent-notices"
import { setAgentSsh } from "@/lib/actions/agent-ssh"
import {
  pingAgentWebhook,
  removeAgentWebhook,
  setAgentWebhook,
} from "@/lib/actions/agent-webhooks"
import {
  createAnnouncement,
  deleteAnnouncement,
  updateAnnouncement,
} from "@/lib/actions/bulletin"
import {
  createAgent,
  createAgentKey,
  disableAgent,
  revokeAgentKey,
  setPrimaryAgent,
} from "@/lib/actions/agents"
import {
  addChannelMembers,
  createChannel,
  deleteChatMessage,
  editChatMessage,
  joinChannel,
  leaveChannel,
  markChannelRead,
  openDm,
  removeChannelMember,
  setChannelNotify,
  updateChannel,
} from "@/lib/actions/chat"
import { setChannelNickname } from "@/lib/actions/chat-nicknames"
import {
  addMessageReaction,
  removeMessageReaction,
} from "@/lib/actions/chat-reactions"
import { closePoll, createPoll, votePoll } from "@/lib/actions/chat-polls"
import { endCall, getCallToken, startCall } from "@/lib/actions/calls"
import {
  dismissStannyFromCall,
  inviteStannyToCall,
  startCallRecording,
  stopCallRecording,
} from "@/lib/actions/call-extras"
import {
  attachFileToChat,
  removeChatAttachment,
} from "@/lib/actions/chat-attachments"
import { type Action, errorMessage, runAction } from "@/lib/actions/define"
import { requireActor } from "@/lib/auth/session"

// The chat pages' writes: the same actions MCP and agents run.

async function call<T>(action: Action, input: unknown) {
  const actor = await requireActor("/chat")
  try {
    const result = (await runAction(action, actor, input)) as T
    revalidatePath("/chat", "layout")
    revalidatePath("/inbox/settings")
    return { result }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

/** Nothing on the page changes until the message is sent. */
export async function attachCloudFile(channel_id: string, file_id: string) {
  const actor = await requireActor("/chat")
  try {
    return {
      result: await runAction(attachFileToChat, actor, { channel_id, file_id }),
    }
  } catch (error) {
    return { error: errorMessage(error) }
  }
}

export const removeFile = async (attachment_id: string) =>
  call(removeChatAttachment, { attachment_id })
export const edit = async (message_id: string, body: string) =>
  call(editChatMessage, { message_id, body })
export const remove = async (message_id: string) =>
  call(deleteChatMessage, { message_id })
export const react = async (message_id: string, emoji: string, on: boolean) =>
  call(on ? addMessageReaction : removeMessageReaction, { message_id, emoji })
export const newPoll = async (input: unknown) => call(createPoll, input)
export const vote = async (message_id: string, option_ids: string[]) =>
  call(votePoll, { message_id, option_ids })
export const endPoll = async (message_id: string) =>
  call(closePoll, { message_id })
export const dm = async (who: string) =>
  call<{ channel_id: string }>(openDm, { with: who })
export const newChannel = async (input: unknown) =>
  call<{ id: string }>(createChannel, input)
export const join = async (channel_id: string) =>
  call(joinChannel, { channel_id })
export const leave = async (channel_id: string) =>
  call(leaveChannel, { channel_id })
export const addMembers = async (channel_id: string, members: string[]) =>
  call(addChannelMembers, { channel_id, members })
export const removeMember = async (channel_id: string, member: string) =>
  call(removeChannelMember, { channel_id, member })
export const changeChannel = async (input: unknown) =>
  call(updateChannel, input)
export const setNotify = async (channel_id: string, notify: string) =>
  call(setChannelNotify, { channel_id, notify })
export const rename = async (
  channel_id: string,
  member: string,
  nickname: string | null
) => call(setChannelNickname, { channel_id, member, nickname })
export const newAgent = async (handle: string, name: string) =>
  call(createAgent, { handle, name })
export const newAgentKey = async (agent_id: string, name: string) =>
  call<{ token: string }>(createAgentKey, { agent_id, name })
export const revokeKey = async (id: string) => call(revokeAgentKey, { id })
export const setAgentDisabled = async (agent_id: string, disabled: boolean) =>
  call(disableAgent, { agent_id, disabled })

export const saveAgentAvatar = async (agent_id: string, base64: string) =>
  call(setAgentAvatar, { agent_id, base64 })
export const dropAgentAvatar = async (agent_id: string) =>
  call(removeAgentAvatar, { agent_id })

export const saveAgentSsh = async (input: unknown) => call(setAgentSsh, input)

export const saveAgentWebhook = async (
  agent_id: string,
  url: string,
  rotate_secret = false
) =>
  call<{ url: string; secret: string }>(setAgentWebhook, {
    agent_id,
    url,
    rotate_secret,
  })
export const dropAgentWebhook = async (agent_id: string) =>
  call(removeAgentWebhook, { agent_id })
export const testAgentWebhook = async (agent_id: string) =>
  call(pingAgentWebhook, { agent_id })

export const setPrimary = async (agent_id: string | null) =>
  call(setPrimaryAgent, { agent_id })

export const setAgentNotice = async (
  kind: "tasks" | "mentions" | "direct_messages",
  on: boolean
) => call(setAgentNoticeSettings, { [kind]: on })

// Read as the member sees it: no revalidation, the page already shows it.
export async function markRead(
  channel_id: string,
  seq: number,
  thread_root_id?: string
) {
  const actor = await requireActor("/chat")
  await runAction(markChannelRead, actor, {
    channel_id,
    seq,
    ...(thread_root_id && { thread_root_id }),
  }).catch(() => {})
}

// Announcements in the WinLab channel (issue 517).
export const announce = async (input: {
  title: string
  content: string
  notify: boolean
}) => call(createAnnouncement, input)
export const changeAnnouncement = async (input: {
  id: string
  title: string
  content: string
}) => call(updateAnnouncement, input)
export const removeAnnouncement = async (id: string) =>
  call(deleteAnnouncement, { id })

// ---- Calls (issue 526) ----

export const startCallAction = async (channel_id: string) =>
  call<{ call_id: string; channel_id: string; existing: boolean }>(startCall, {
    channel_id,
  })
export const callTokenAction = async (call_id: string) =>
  call<{
    call_id: string
    url: string
    token: string
    max_cameras: number
    can_record: boolean
  }>(getCallToken, { call_id })
export const endCallAction = async (call_id: string) =>
  call(endCall, { call_id })
export const recordCallAction = async (call_id: string, on: boolean) =>
  call(on ? startCallRecording : stopCallRecording, { call_id })
export const stannyInCallAction = async (call_id: string, here: boolean) =>
  call(here ? inviteStannyToCall : dismissStannyFromCall, { call_id })
