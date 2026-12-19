ALTER TABLE "door_voice_clips" DROP CONSTRAINT "door_voice_clips_text_unique";--> statement-breakpoint
ALTER TABLE "door_greetings" ADD COLUMN "voice" text;--> statement-breakpoint
ALTER TABLE "door_voice_clips" ADD COLUMN "voice" text DEFAULT 'cctseng' NOT NULL;--> statement-breakpoint
ALTER TABLE "door_voice_clips" ADD COLUMN "leveled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Every clip so far came from the old offline job, which levelled it.
UPDATE "door_voice_clips" SET "leveled" = true;--> statement-breakpoint
ALTER TABLE "door_voice_clips" ADD CONSTRAINT "door_voice_clips_voice_text_unique" UNIQUE("voice","text");