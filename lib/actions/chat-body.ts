import { sql } from "drizzle-orm"

/** A message's text for mail, notices and inbox previews: a message sent
 * with files and no text (issue 519) reads as its file names in brackets,
 * e.g. "[IMG_0001.jpg, notes.pdf]", never as nothing. Columns are named
 * with their table, since drizzle leaves them bare and the subquery has an
 * id of its own. */
export const bodyOrFiles = sql<string>`case when "chat_messages"."body" = '' and "chat_messages"."deleted_at" is null then coalesce((select '[' || string_agg(a.name, ', ' order by a.position) || ']' from chat_attachments a where a.message_id = "chat_messages"."id"), '') else "chat_messages"."body" end`
