ALTER TABLE "inbox_settings" ADD COLUMN "mail_messages" text DEFAULT 'daily' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD COLUMN "mail_tasks" text DEFAULT 'immediate' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD COLUMN "last_digest_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD CONSTRAINT "inbox_settings_mail" CHECK ("inbox_settings"."mail_messages" in ('immediate', 'daily', 'off') and "inbox_settings"."mail_tasks" in ('immediate', 'daily', 'off'));