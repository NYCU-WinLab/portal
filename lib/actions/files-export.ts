import { eq } from "drizzle-orm"
import { z } from "zod"

import { defineAction } from "@/lib/actions/define"
import { requireCloud } from "@/lib/actions/files"
import {
  countAccess,
  DOWNLOADS_PER_HOUR,
  recordAccess,
} from "@/lib/actions/files-usage"
import { db } from "@/lib/db"
import { cloudNodes as nodes, cloudSpaces as spaces } from "@/lib/db/schema"
import { downloadUrl } from "@/lib/files"
import { Refusal } from "@/lib/refusal"

// Everything a member owns, not in the trash, laid out as their folders.
// Only their own space is read, so there is nothing to ask permission for
// beyond who is asking. A file's ticket is made when the zip reaches it, not
// before: a large export takes longer than a ticket lasts.

export type ExportFile = {
  /** Path inside the zip, `/` between folders. */
  path: string
  size: number
  modified: Date
  /** A fresh download address for this file's bytes. */
  address: () => Promise<string>
}

export const exportMyFiles = defineAction({
  name: "export_my_files",
  title: "匯出我的檔案",
  description:
    "Lists every file the member owns that is not in the trash, with its path in their folder layout, for the zip at /cloud/export. Counts as one download.",
  kind: "query",
  input: z.object({}),
  mcpExcludedBecause:
    "It hands the browser route a ticket per file for one zip stream; agents read files with get_file and get_file_download.",
  run: async (actor): Promise<{ files: ExportFile[] }> => {
    requireCloud(actor)
    const recent = await countAccess({
      userId: actor.userId,
      kind: "download",
      since: new Date(Date.now() - 3600e3),
    })
    if (recent >= DOWNLOADS_PER_HOUR)
      throw new Refusal("下載太頻繁，請稍後再試")
    const rows = await db
      .select({ node: nodes })
      .from(nodes)
      .innerJoin(spaces, eq(spaces.id, nodes.spaceId))
      .where(eq(spaces.userId, actor.userId))
    const byId = new Map(rows.map(({ node }) => [node.id, node]))
    const folders = new Map<string, string | null>()
    // The folder prefix ("" at the top, else "a/b/"), or null when the folder
    // or one above it is in the trash.
    const prefix = (id: string | null): string | null => {
      if (!id) return ""
      if (folders.has(id)) return folders.get(id)!
      const node = byId.get(id)
      const above = node && !node.trashedAt ? prefix(node.parentId) : null
      const found = node && above !== null ? `${above}${node.name}/` : null
      folders.set(id, found)
      return found
    }
    const files: ExportFile[] = []
    for (const { node } of rows) {
      if (node.kind !== "file" || node.trashedAt) continue
      const above = prefix(node.parentId)
      if (above === null) continue
      files.push({
        path: above + node.name,
        size: node.size,
        modified: node.updatedAt,
        address: async () => (await downloadUrl(node.objectId!, node.name)).url,
      })
    }
    files.sort((a, b) => a.path.localeCompare(b.path))
    await recordAccess(db, { kind: "download", userId: actor.userId })
    return { files }
  },
})
