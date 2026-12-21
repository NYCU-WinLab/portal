ALTER TABLE "cloud"."texts" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cloud"."texts" ADD COLUMN "retry_at" timestamp with time zone;