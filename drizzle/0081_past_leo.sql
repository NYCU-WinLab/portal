DROP INDEX "mail_outbox_created_at_index";--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD COLUMN "kind" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
CREATE INDEX "mail_outbox_next_attempt_at_index" ON "mail_outbox" USING btree ("next_attempt_at") WHERE "mail_outbox"."sent_at" is null;
--> statement-breakpoint
UPDATE "mail_outbox" SET "next_attempt_at" = NULL WHERE "sent_at" IS NOT NULL OR "attempts" >= 5;
