import { and, eq, isNull } from "drizzle-orm"
import { z } from "zod"

import {
  openDmChannel,
  postChatMessage,
  requireMember,
  selfDmKey,
} from "@/lib/actions/chat"
import { defineAction, Refusal } from "@/lib/actions/define"
import { access, nodeId, requireCloud } from "@/lib/actions/files"
import { listFileShares, shareFile } from "@/lib/actions/files-share"
import { clientRef } from "@/lib/actions/inbox-safety"
import { queueMail } from "@/lib/actions/mail"
import { db } from "@/lib/db"
import { chatChannels, user } from "@/lib/db/schema"
import { mailBody } from "@/lib/mail-body"

// Issue 721: a lab service that keeps a member's file in their cloud (a
// meeting recording) tells the people it belongs to. With a project group,
// the file is shared with the group to read and its card is posted in the
// group's channel; without one, the card goes to the member's own dm. It is
// the one way a cloud-scope token shares anything, and only that way: the
// member's own file, read access, a group whose channel they are in. The
// words are the portal's own: the application names what happened and a
// title, never free text, so it cannot @mention anyone (the member's agent
// sits in their dm), link or put a card in the member's name.

const REASONS = {
  no_space: "雲端空間不夠",
  too_large: "檔案超過雲端的單檔上限",
  no_link: "還沒連結雲端",
} as const

/** A title as plain words: letters, digits, spaces and a few marks. Gone
 * are @, :, / , dots and Markdown, so it makes no mention, link or card. */
export const plainTitle = (title: string) =>
  title
    .replace(/[^\p{L}\p{N} ,\-\u2013\u2014，、。：；（）「」『』]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "會議"

function wordsFor(input: {
  id?: string
  title: string
  reason?: keyof typeof REASONS
}) {
  const title = plainTitle(input.title)
  if (input.id) return `會議錄影：${title}`
  return `會議錄影「${title}」沒存進你的雲端（${REASONS[input.reason!]}），先留在原本的地方，沒有刪除。`
}

export const shareRecordingToChat = defineAction({
  name: "share_recording_to_chat",
  title: "分享到聊天",
  description:
    "Posts a card of a recording the signed-in member owns in the lab's own cloud, as 會議錄影：<title>. With group (a project group's slug from list_project_groups), it shares the file with that group to read, unless it is shared with them already, and posts in the group's chat channel, which the member must be in. Without group, it posts in the member's own direct message (notes to self) and shares nothing; there id may be left out with a reason (no_space, too_large or no_link) to tell the member a recording was not kept in their cloud. The portal writes the words; title is shown as plain text. The owner may stop the share later with unshare_file. Pass the same client_ref to make a retry safe.",
  kind: "mutation",
  confirm: true,
  input: z.object({
    id: nodeId.optional(),
    group: z.string().trim().min(1).max(200).optional(),
    title: z.string().max(200),
    reason: z.enum(Object.keys(REASONS) as [keyof typeof REASONS]).optional(),
    client_ref: clientRef,
  }),
  run: async (actor, input) => {
    requireCloud(actor)
    if (!input.id === !input.reason)
      throw new Refusal("給一個檔案，或沒存進雲端的原因")
    if (input.id) {
      const { node } = await access(actor, input.id, "owner")
      if (node.kind !== "file") throw new Refusal("只能分享檔案")
    } else if (input.group) throw new Refusal("分享到專案頻道要選一個檔案")
    let channelId: string
    if (input.group) {
      const [channel] = await db
        .select({ id: chatChannels.id })
        .from(chatChannels)
        .where(
          and(
            eq(chatChannels.groupSlug, input.group),
            isNull(chatChannels.archivedAt)
          )
        )
      if (!channel) throw new Refusal("這個專案群組沒有聊天頻道")
      await requireMember(actor, channel.id)
      // An existing share stays as it is: a group that may edit keeps it.
      const id = input.id!
      const { shares } = await listFileShares.run(actor, { id })
      if (!shares.some((s) => s.group === input.group))
        await shareFile.run(actor, {
          id,
          group: input.group,
          role: "viewer",
        })
      channelId = channel.id
    } else {
      const own = await openDmChannel(
        db,
        actor.userId,
        selfDmKey(actor.userId),
        {
          users: [actor.userId],
          agents: [],
        }
      )
      channelId = own.id
    }
    // A note to oneself raises no unread count and no push, so a recording
    // that was not kept is also mailed: to the member alone, in fixed words
    // without the meeting's title. It is queued in the message's own
    // transaction, so a retry with the same client_ref mails once and a
    // failed mail posts nothing.
    const [me] = input.reason
      ? await db
          .select({ email: user.email })
          .from(user)
          .where(eq(user.id, actor.userId))
      : []
    const reason = input.reason
    const sent = await postChatMessage(
      actor,
      {
        channel_id: channelId,
        body: wordsFor(input),
        refs: input.id ? [{ kind: "file", id: input.id }] : [],
        client_ref: input.client_ref,
      },
      reason && me?.email
        ? async (tx) => {
            await queueMail(tx, {
              kind: "cloud_recording",
              to: [me.email],
              subject: "[WinLab] 一支會議錄影沒存進你的雲端",
              ...mailBody({
                title: "一支會議錄影沒存進你的雲端",
                paragraphs: [
                  `原因：${REASONS[reason]}。`,
                  "錄影沒有刪除，先留在原本的地方。處理好之後，可以到 meet 的錄影頁再存一次。",
                ],
                action: {
                  label: "看錄影",
                  url: "https://meet.winlab.tw/recordings",
                },
              }),
            })
          }
        : undefined
    )
    return { channel_id: channelId, message_id: sent.message_id }
  },
})
