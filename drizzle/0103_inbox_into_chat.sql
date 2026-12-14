-- Issue 497: the inbox moves into chat. Each old thread becomes a chat
-- thread: its first post is the root message, whose id is the old thread id
-- (so thread ids in links, held sends and agents' memory still work), and
-- the other posts are replies that keep their ids. A thread goes to the dm
-- of its 2 people, its project group's channel, or a private channel of its
-- own named by the subject. Recipients become thread follows with the same
-- role, read mark, agent mark and archive. Tasks keep their row. Events that
-- named a first post now name the root. Nothing new is queued: no event,
-- mail or webhook fires for old posts. The old tables stay untouched for
-- the rollback (deploy/rollback-0103.sql) and go in a later release.
ALTER TABLE "inbox_events" DROP CONSTRAINT "inbox_events_thread_id_inbox_threads_id_fk";
--> statement-breakpoint
ALTER TABLE "inbox_events" DROP CONSTRAINT "inbox_events_post_id_inbox_posts_id_fk";
--> statement-breakpoint
CREATE TEMP TABLE "inbox_move" ON COMMIT DROP AS
SELECT t.id AS thread_id, t.subject, t.group_slug, t.created_by, t.created_at,
  coalesce((SELECT array_agg(r.user_id ORDER BY r.user_id::text COLLATE "C")
    FROM inbox_recipients r WHERE r.thread_id = t.id), '{}') AS people,
  NULL::text AS dm_key,
  NULL::uuid AS channel_id
FROM inbox_threads t
WHERE EXISTS (SELECT 1 FROM inbox_posts p WHERE p.thread_id = t.id);
--> statement-breakpoint
-- Project group threads: one channel per group, with everyone ever sent to.
INSERT INTO chat_channels (kind, name, group_slug)
SELECT DISTINCT 'private', left(group_slug, 80), group_slug
FROM inbox_move WHERE group_slug IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE inbox_move m SET channel_id = c.id
FROM chat_channels c WHERE c.group_slug = m.group_slug;
--> statement-breakpoint
-- Two people: their dm, keyed as openDmChannel keys it.
UPDATE inbox_move SET dm_key = 'u:' || people[1]::text || '|u:' || people[2]::text
WHERE group_slug IS NULL AND cardinality(people) = 2;
--> statement-breakpoint
INSERT INTO chat_channels (kind, dm_key)
SELECT DISTINCT 'dm', dm_key FROM inbox_move WHERE dm_key IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE inbox_move m SET channel_id = c.id
FROM chat_channels c WHERE m.dm_key IS NOT NULL AND c.dm_key = m.dm_key;
--> statement-breakpoint
-- Anything else: a private channel of its own, the sender its owner.
UPDATE inbox_move SET channel_id = gen_random_uuid() WHERE channel_id IS NULL;
--> statement-breakpoint
INSERT INTO chat_channels (id, kind, name, created_by, created_at)
SELECT m.channel_id, 'private', left(m.subject, 80), m.created_by, m.created_at
FROM inbox_move m
WHERE m.group_slug IS NULL AND m.dm_key IS NULL;
--> statement-breakpoint
INSERT INTO chat_members (channel_id, user_id, role)
SELECT DISTINCT m.channel_id, p.user_id,
  CASE WHEN m.group_slug IS NULL AND m.dm_key IS NULL AND p.user_id = m.created_by
    THEN 'owner' ELSE 'member' END
FROM inbox_move m, unnest(m.people) AS p(user_id)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Posts, in order: the first of each thread is its root.
CREATE TEMP TABLE "inbox_msgs" ON COMMIT DROP AS
SELECT p.id AS post_id, m.thread_id, m.channel_id, m.subject, p.author_id,
  p.body, p.origin, p.client, p.client_ref, p.created_at,
  row_number() OVER (PARTITION BY p.thread_id ORDER BY p.created_at, p.id) AS n,
  c.last_seq + row_number() OVER (
    PARTITION BY m.channel_id ORDER BY p.created_at, p.id) AS seq
FROM inbox_posts p
JOIN inbox_move m ON m.thread_id = p.thread_id
JOIN chat_channels c ON c.id = m.channel_id;
--> statement-breakpoint
INSERT INTO chat_messages (id, channel_id, seq, thread_root_id, thread_title,
  author_user_id, origin, client, body, client_ref, created_at)
SELECT CASE WHEN x.n = 1 THEN x.thread_id ELSE x.post_id END,
  x.channel_id, x.seq,
  CASE WHEN x.n = 1 THEN NULL ELSE x.thread_id END,
  CASE WHEN x.n = 1 THEN x.subject END,
  x.author_id, x.origin, x.client, x.body,
  -- A ref the member already used in chat stays with the chat message.
  CASE WHEN EXISTS (SELECT 1 FROM chat_messages o
      WHERE o.author_user_id = x.author_id AND o.author_agent_id IS NULL
        AND o.client_ref = x.client_ref)
    THEN NULL ELSE x.client_ref END,
  x.created_at
FROM inbox_msgs x
ORDER BY x.channel_id, x.seq;
--> statement-breakpoint
UPDATE chat_channels c SET last_seq = s.top
FROM (SELECT channel_id, max(seq) AS top FROM inbox_msgs GROUP BY channel_id) s
WHERE c.id = s.channel_id;
--> statement-breakpoint
-- Who is in each thread and where they stand: read up to the newest post
-- at or before read_at, as unread compared post times with it.
INSERT INTO chat_thread_follows (thread_root_id, user_id, role, last_read_seq,
  agent_seen_at, hidden_at)
SELECT r.thread_id, r.user_id, r.role,
  coalesce((SELECT max(x.seq) FROM inbox_msgs x
    WHERE x.thread_id = r.thread_id AND x.created_at <= r.read_at), 0),
  r.agent_seen_at, r.archived_at
FROM inbox_recipients r JOIN inbox_move m ON m.thread_id = r.thread_id;
--> statement-breakpoint
INSERT INTO chat_tasks (thread_root_id, status, due_on, gitlab_url, closed_at)
SELECT t.thread_id, t.status, t.due_on, t.gitlab_url, t.closed_at
FROM inbox_tasks t JOIN inbox_move m ON m.thread_id = t.thread_id;
--> statement-breakpoint
-- The channel's main line: read up to just before the first moved thread
-- someone else started that the member has not read, else to the end.
UPDATE chat_members cm SET last_read_seq = greatest(cm.last_read_seq, coalesce(
  (SELECT min(x.seq) - 1 FROM inbox_msgs x
    LEFT JOIN chat_thread_follows f
      ON f.thread_root_id = x.thread_id AND f.user_id = cm.user_id
    WHERE x.n = 1 AND x.channel_id = cm.channel_id
      AND x.author_id IS DISTINCT FROM cm.user_id
      AND coalesce(f.last_read_seq, 0) < x.seq),
  (SELECT c.last_seq FROM chat_channels c WHERE c.id = cm.channel_id)))
WHERE cm.user_id IS NOT NULL
  AND cm.channel_id IN (SELECT channel_id FROM inbox_move);
--> statement-breakpoint
-- Events: a first post's id is now its thread's root id.
UPDATE inbox_events e SET post_id = x.thread_id
FROM inbox_msgs x WHERE x.n = 1 AND e.post_id = x.post_id;
--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_thread_id_chat_messages_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_post_id_chat_messages_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;
