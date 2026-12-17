CREATE TABLE "gallery_memes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"uploader_id" uuid,
	"media_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"duration_seconds" real,
	"bytes" integer NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gallery_memes_media_type" CHECK (media_type in ('image', 'video'))
);
--> statement-breakpoint
ALTER TABLE "gallery_memes" ADD CONSTRAINT "gallery_memes_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gallery_memes_created_at" ON "gallery_memes" USING btree ("created_at");