import { sql } from "drizzle-orm"

import { cardKinds, kindNames } from "@/lib/chat/refs"

const kinds = cardKinds
  .map((kind, at) => `('${kind}', '${kindNames[kind].name}', ${at})`)
  .join(", ")

/** A message's text for mail, notices and inbox previews: a message sent
 * with files and no text (issue 519) reads as its file names in brackets,
 * e.g. "[IMG_0001.jpg, notes.pdf]", and one with only cards (issue 662) as
 * what they are, "[照片]", never as nothing and never by their titles.
 * Columns are named with their table, since drizzle leaves them bare and the
 * subquery has an id of its own. */
export const bodyOrFiles = sql<string>`case when "chat_messages"."body" = '' and "chat_messages"."deleted_at" is null then coalesce((select '[' || string_agg(a.name, ', ' order by a.position) || ']' from chat_attachments a where a.message_id = "chat_messages"."id"), (select '[' || string_agg(k.name, '、' order by k.at) || ']' from (values ${sql.raw(kinds)}) k(kind, name, at) where exists (select 1 from jsonb_array_elements("chat_messages"."refs") r where r ->> 'kind' = k.kind)), '') else "chat_messages"."body" end`
