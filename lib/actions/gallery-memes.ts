import { randomUUID } from "node:crypto"

import { desc, eq, ilike, or } from "drizzle-orm"
import { z } from "zod"

import { isAdmin } from "@/lib/actions/authz"
import { type Actor, defineAction, Refusal } from "@/lib/actions/define"
import { db } from "@/lib/db"
import { galleryMemes as memes, user } from "@/lib/db/schema"
import {
  MAX_MEME_BYTES,
  MAX_MEME_SECONDS,
  processMeme,
} from "@/lib/gallery/meme-media"
import { memeFiles } from "@/lib/gallery/nextcloud"

// The gallery's meme area (issue 704): pictures, GIFs and short silent clips
// members keep to send in chat. Every member sees all of them; a meme sent in
// chat is a card (kind meme) that each reader loads from here, so removing
// one removes it from old messages too.

const PAGE = 60

const shown = {
  id: memes.id,
  name: memes.name,
  mediaType: memes.mediaType,
  width: memes.width,
  height: memes.height,
  durationSeconds: memes.durationSeconds,
  sourceUrl: memes.sourceUrl,
  uploaderId: memes.uploaderId,
  uploaderName: user.name,
  createdAt: memes.createdAt,
}

const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`

export const listMemes = defineAction({
  name: "list_memes",
  title: "梗圖",
  description: `The gallery's meme area, newest first, ${PAGE} per page (pass offset for the next; nextOffset is null at the end): pictures, GIFs and short silent clips members keep to send in chat. query matches the name or who added it. Send one with send_chat_message refs [{ kind: "meme", id }].`,
  kind: "query",
  input: z.object({
    query: z.string().trim().max(200).optional(),
    offset: z.number().int().min(0).default(0),
  }),
  run: async (_actor, { query, offset }) => {
    const rows = await db
      .select(shown)
      .from(memes)
      .leftJoin(user, eq(user.id, memes.uploaderId))
      .where(
        query
          ? or(ilike(memes.name, like(query)), ilike(user.name, like(query)))
          : undefined
      )
      .orderBy(desc(memes.createdAt), desc(memes.id))
      .limit(PAGE + 1)
      .offset(offset)
    return {
      memes: rows.slice(0, PAGE),
      nextOffset: rows.length > PAGE ? offset + PAGE : null,
    }
  },
})

export const getMeme = defineAction({
  name: "get_meme",
  title: "一張梗圖",
  description:
    "One meme of the meme area: name, picture or clip, size, who added it, where it was found (sourceUrl) and whether the caller may remove it.",
  kind: "query",
  input: z.object({ id: z.uuid("找不到這張梗圖") }),
  run: async (actor, { id }) => {
    const [meme] = await db
      .select(shown)
      .from(memes)
      .leftJoin(user, eq(user.id, memes.uploaderId))
      .where(eq(memes.id, id))
    if (!meme) throw new Refusal("找不到這張梗圖")
    return {
      ...meme,
      canRemove:
        meme.uploaderId === actor.userId || (await isAdmin(actor, "gallery")),
    }
  },
  card: {
    kind: "meme",
    path: "/gallery/memes?m=:id",
    input: (id) => ({ id }),
    render: (meme) => ({
      look: "meme",
      id: meme.id,
      title: meme.name,
      media: meme.mediaType === "video" ? "video" : "image",
      width: meme.width,
      height: meme.height,
    }),
  },
})

const sourceUrl = z
  .url({ protocol: /^https?$/, error: "來源要是網址" })
  .max(2000)
  .optional()

export const addMeme = defineAction({
  name: "add_meme",
  title: "新增梗圖",
  description: `Adds a meme to the meme area from a file (base64, up to ${MAX_MEME_BYTES / 1024 / 1024} MB): a picture (JPEG, PNG, WebP, AVIF, HEIC), an animated GIF or WebP (kept animated), or a video of up to ${MAX_MEME_SECONDS} seconds (stored as a silent clip that chat plays on a loop, like a GIF). name is what members search for; source_url is where it was found (kept as a link, not fetched). Every member sees it. Returns its id, to send with send_chat_message refs [{ kind: "meme", id }].`,
  kind: "mutation",
  additive: true,
  input: z.object({
    name: z.string().trim().min(1, "要有名稱").max(200),
    base64: z.base64("檔案要是 base64"),
    source_url: sourceUrl,
  }),
  run: async (actor, input) => {
    const processed = await processMeme(Buffer.from(input.base64, "base64"))
    const id = randomUUID()
    await memeFiles.put(id, processed.files)
    try {
      await db.insert(memes).values({
        id,
        name: input.name,
        uploaderId: actor.userId,
        mediaType: processed.mediaType,
        width: processed.width,
        height: processed.height,
        durationSeconds: processed.durationSeconds,
        bytes: processed.bytes,
        sourceUrl: input.source_url ?? null,
      })
    } catch (error) {
      await memeFiles.remove(id).catch(() => {})
      throw error
    }
    return { id, mediaType: processed.mediaType }
  },
})

export const updateMeme = defineAction({
  name: "update_meme",
  title: "編輯梗圖",
  description:
    "Renames a meme or changes its source link (empty string clears it). Only who added it or a gallery admin.",
  kind: "mutation",
  idempotent: true,
  input: z.object({
    id: z.uuid("找不到這張梗圖"),
    name: z.string().trim().min(1, "要有名稱").max(200).optional(),
    source_url: sourceUrl.or(z.literal("")),
  }),
  run: async (actor, { id, name, source_url }) => {
    await requireOwner(actor, id)
    if (name === undefined && source_url === undefined) return { id }
    await db
      .update(memes)
      .set({
        ...(name !== undefined && { name }),
        ...(source_url !== undefined && { sourceUrl: source_url || null }),
      })
      .where(eq(memes.id, id))
    return { id }
  },
})

async function requireOwner(actor: Actor, id: string) {
  const [meme] = await db
    .select({ uploaderId: memes.uploaderId })
    .from(memes)
    .where(eq(memes.id, id))
  if (!meme) throw new Refusal("找不到這張梗圖")
  if (meme.uploaderId !== actor.userId && !(await isAdmin(actor, "gallery")))
    throw new Refusal("只有新增的人或管理員可以改")
}

export const deleteMeme = defineAction({
  name: "delete_meme",
  title: "刪除梗圖",
  description:
    "Removes a meme with its files; messages that sent it then show it as gone. Only who added it or a gallery admin. Cannot be undone.",
  kind: "mutation",
  idempotent: true,
  input: z.object({ id: z.uuid("找不到這張梗圖") }),
  run: async (actor, { id }) => {
    await requireOwner(actor, id)
    await db.delete(memes).where(eq(memes.id, id))
    // The row goes first: a file left behind costs space, a row left
    // without files shows a broken picture.
    await memeFiles.remove(id).catch(() => {})
    return { id }
  },
})

export const getMemeFile = defineAction({
  name: "get_meme_file",
  title: "梗圖檔案",
  description: "Whether a meme exists and which kind, for the media route.",
  kind: "query",
  mcpExcludedBecause:
    "the media route serves the bytes; get_meme already tells agents the kind",
  input: z.object({ id: z.uuid() }),
  run: async (_actor, { id }) => {
    const [row] = await db
      .select({ mediaType: memes.mediaType })
      .from(memes)
      .where(eq(memes.id, id))
    return row ? { mediaType: row.mediaType } : null
  },
})
