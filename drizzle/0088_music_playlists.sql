CREATE TABLE "music_playlist_items" (
	"playlist_id" uuid NOT NULL,
	"video_id" text NOT NULL,
	"sort" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "music_playlist_items_playlist_id_video_id_pk" PRIMARY KEY("playlist_id","video_id")
);
--> statement-breakpoint
CREATE TABLE "music_playlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "music_playlist_items" ADD CONSTRAINT "music_playlist_items_playlist_id_music_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."music_playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlist_items" ADD CONSTRAINT "music_playlist_items_video_id_music_tracks_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."music_tracks"("video_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlists" ADD CONSTRAINT "music_playlists_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "music_playlist_items_sort" ON "music_playlist_items" USING btree ("playlist_id","sort");--> statement-breakpoint
CREATE INDEX "music_playlists_owner" ON "music_playlists" USING btree ("owner_id","updated_at");--> statement-breakpoint
-- Every YouTube playlist a member queued before playlists existed becomes
-- their own playlist, named as YouTube named it when it was queued.
INSERT INTO "music_playlists" ("owner_id", "title", "source", "created_at", "updated_at")
SELECT g.added_by, coalesce(g.title, 'YouTube 歌單'), g.playlist_id, g.first_at, g.last_at
FROM (
  SELECT q.added_by, q.playlist_id, min(q.created_at) AS first_at, max(q.created_at) AS last_at,
    (SELECT a.detail->>'title'
       FROM "music_activities" a
       JOIN "music_queue_items" q2
         ON q2.added_by = a.user_id
        AND q2.playlist_id = q.playlist_id
        AND abs(extract(epoch FROM a.created_at - q2.created_at)) < 120
      WHERE a.kind = 'playlist' AND a.user_id = q.added_by AND a.detail ? 'title'
      ORDER BY a.created_at DESC
      LIMIT 1) AS title
  FROM "music_queue_items" q
  WHERE q.playlist_id IS NOT NULL AND q.added_by IS NOT NULL
  GROUP BY q.added_by, q.playlist_id
) g;--> statement-breakpoint
INSERT INTO "music_playlist_items" ("playlist_id", "video_id", "sort", "created_at")
SELECT s.id, s.video_id, row_number() OVER (PARTITION BY s.id ORDER BY s.first_sort), s.first_at
FROM (
  SELECT p.id, q.video_id, min(q.sort) AS first_sort, min(q.created_at) AS first_at
  FROM "music_playlists" p
  JOIN "music_queue_items" q ON q.playlist_id = p.source AND q.added_by = p.owner_id
  GROUP BY p.id, q.video_id
) s;
