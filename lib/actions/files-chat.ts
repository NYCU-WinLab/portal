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
import { db } from "@/lib/db"
import { chatChannels } from "@/lib/db/schema"

// Issue 721: a lab service that keeps a member's file in their cloud (a
// meeting recording) tells the people it belongs to. With a project group,
// the file is shared with the group to read and its card is posted in the
// group's channel; without one, the card goes to the member's own dm. It is
// the one way a cloud-scope token shares anything, and only that way: the
// member's own file, read access, a group whose channel they are in.

export const shareFileToChat = defineAction({
  name: "share_file_to_chat",
  title: "分享到聊天",
  description:
    "Posts a card of a file the signed-in member owns in the lab's own cloud, with a short message. With group (a project group's slug from list_project_groups), it shares the file with that group to read, unless it is shared with them already, and posts in the group's chat channel, which the member must be in. Without group, it posts in the member's own direct message (notes to self) and shares nothing; there id may be left out, to send the message alone (a service telling the member a file could not be kept). The owner may stop the share later with unshare_file. Pass the same client_ref to make a retry safe.",
  kind: "mutation",
  input: z.object({
    id: nodeId.optional(),
    group: z.string().trim().min(1).max(200).optional(),
    body: z
      .string()
      .trim()
      .min(1, "內容不能空白")
      .max(1000, "內容最多 1000 字"),
    client_ref: clientRef,
  }),
  run: async (actor, input) => {
    requireCloud(actor)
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
    const sent = await postChatMessage(actor, {
      channel_id: channelId,
      body: input.body,
      refs: input.id ? [{ kind: "file", id: input.id }] : [],
      client_ref: input.client_ref,
    })
    return { channel_id: channelId, message_id: sent.message_id }
  },
})
