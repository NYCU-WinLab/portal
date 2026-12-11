CREATE TABLE "music_playlist_songs" (
	"playlist_id" uuid NOT NULL,
	"video_id" text NOT NULL,
	"sort" double precision NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "music_playlist_songs_playlist_id_video_id_pk" PRIMARY KEY("playlist_id","video_id")
);
--> statement-breakpoint
CREATE TABLE "music_playlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"visibility" text DEFAULT 'private' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "music_playlist_songs" ADD CONSTRAINT "music_playlist_songs_playlist_id_music_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."music_playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlist_songs" ADD CONSTRAINT "music_playlist_songs_video_id_music_tracks_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."music_tracks"("video_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlists" ADD CONSTRAINT "music_playlists_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "music_playlist_songs_order" ON "music_playlist_songs" USING btree ("playlist_id","sort");--> statement-breakpoint
CREATE INDEX "music_playlists_owner" ON "music_playlists" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "music_playlists_visibility" ON "music_playlists" USING btree ("visibility","updated_at");