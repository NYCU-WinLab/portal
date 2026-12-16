ALTER TABLE "chat_calls" ADD COLUMN "recording_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_calls" ADD COLUMN "recording_egress" text;--> statement-breakpoint
ALTER TABLE "chat_calls" ADD COLUMN "recorded" boolean DEFAULT false NOT NULL;