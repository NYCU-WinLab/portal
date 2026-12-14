-- Rollback of drizzle/0103_inbox_into_chat.sql (issue 497), for going back
-- to an image before the inbox moved into chat. Run it with web stopped,
-- then deploy the older image:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/rollback-0103.sql
-- The old inbox tables were left as they were at the move. This copies into
-- them what the inbox gained since: new threads, new posts, read marks,
-- archives, assignees and task changes. It leaves out what the old inbox
-- never had: posts by agent accounts and deleted messages (their events
-- go too). Chat itself stays, so a later move forward must first undo
-- the copy (see the end).
BEGIN;

-- Threads started since the move: roots with an inbox follow.
INSERT INTO inbox_threads (id, kind, subject, group_slug, created_by,
  created_at, last_post_at)
SELECT r.id,
  CASE WHEN k.thread_root_id IS NULL THEN 'message' ELSE 'task' END,
  r.thread_title, c.group_slug, r.author_user_id, r.created_at, r.created_at
FROM chat_messages r
JOIN chat_channels c ON c.id = r.channel_id
LEFT JOIN chat_tasks k ON k.thread_root_id = r.id
WHERE r.thread_root_id IS NULL
  AND r.thread_title IS NOT NULL
  AND EXISTS (SELECT 1 FROM chat_thread_follows f WHERE f.thread_root_id = r.id
    AND f.role IN ('from', 'to', 'assignee'))
  AND NOT EXISTS (SELECT 1 FROM inbox_threads t WHERE t.id = r.id);

-- Posts since the move. A moved thread's root is its old first post,
-- which is still there; a new thread's root becomes its first post.
INSERT INTO inbox_posts (id, thread_id, author_id, body, origin, client,
  client_ref, created_at)
SELECT m.id, coalesce(m.thread_root_id, m.id), m.author_user_id, m.body,
  m.origin, m.client,
  CASE WHEN EXISTS (SELECT 1 FROM inbox_posts o
      WHERE o.author_id = m.author_user_id AND o.client_ref = m.client_ref)
    THEN NULL ELSE m.client_ref END,
  m.created_at
FROM chat_messages m
JOIN inbox_threads t ON t.id = coalesce(m.thread_root_id, m.id)
WHERE m.author_agent_id IS NULL
  AND m.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM inbox_posts p WHERE p.id = m.id)
  AND NOT (m.thread_root_id IS NULL
    AND EXISTS (SELECT 1 FROM inbox_posts p WHERE p.thread_id = m.id));

UPDATE inbox_threads t SET last_post_at = s.at
FROM (SELECT thread_id, max(created_at) AS at FROM inbox_posts
  GROUP BY thread_id) s
WHERE s.thread_id = t.id;

-- Who is in each thread now, read up to the time of the newest message at
-- or before their mark.
DELETE FROM inbox_recipients
WHERE thread_id IN (SELECT thread_root_id FROM chat_thread_follows);

INSERT INTO inbox_recipients (thread_id, user_id, role, read_at,
  agent_seen_at, archived_at)
SELECT f.thread_root_id, f.user_id, f.role,
  (SELECT max(m.created_at) FROM chat_messages m
    WHERE (m.id = f.thread_root_id OR m.thread_root_id = f.thread_root_id)
      AND m.seq <= f.last_read_seq AND f.last_read_seq > 0),
  f.agent_seen_at, f.hidden_at
FROM chat_thread_follows f
JOIN inbox_threads t ON t.id = f.thread_root_id
WHERE f.role IN ('from', 'to', 'assignee');

INSERT INTO inbox_tasks (thread_id, status, due_on, gitlab_url, closed_at)
SELECT k.thread_root_id, k.status, k.due_on, k.gitlab_url, k.closed_at
FROM chat_tasks k JOIN inbox_threads t ON t.id = k.thread_root_id
ON CONFLICT (thread_id) DO UPDATE SET status = excluded.status,
  due_on = excluded.due_on, gitlab_url = excluded.gitlab_url,
  closed_at = excluded.closed_at;

-- Events: a moved thread's root id names its old first post again; events
-- of what was left out go.
ALTER TABLE inbox_events DROP CONSTRAINT inbox_events_thread_id_chat_messages_id_fk;
ALTER TABLE inbox_events DROP CONSTRAINT inbox_events_post_id_chat_messages_id_fk;

UPDATE inbox_events e SET post_id = (SELECT p.id FROM inbox_posts p
    WHERE p.thread_id = e.thread_id ORDER BY p.created_at, p.id LIMIT 1)
WHERE e.post_id = e.thread_id
  AND NOT EXISTS (SELECT 1 FROM inbox_posts p WHERE p.id = e.post_id);

DELETE FROM inbox_events e
WHERE (e.thread_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM inbox_threads t WHERE t.id = e.thread_id))
  OR (e.post_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM inbox_posts p WHERE p.id = e.post_id));

ALTER TABLE inbox_events ADD CONSTRAINT inbox_events_thread_id_inbox_threads_id_fk
  FOREIGN KEY (thread_id) REFERENCES inbox_threads(id) ON DELETE CASCADE;
ALTER TABLE inbox_events ADD CONSTRAINT inbox_events_post_id_inbox_posts_id_fk
  FOREIGN KEY (post_id) REFERENCES inbox_posts(id) ON DELETE CASCADE;

COMMIT;

-- Moving forward again after this: 0103 is still recorded as applied and
-- chat still holds the threads, so before deploying the newer image, ask
-- for the threads written to the old tables since the rollback to be moved
-- by hand, or restore the dump taken before the move.
