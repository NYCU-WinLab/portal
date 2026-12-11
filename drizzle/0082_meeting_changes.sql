CREATE TABLE "meeting_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"user_id" uuid,
	"via" text NOT NULL,
	"service" text,
	"agent" text,
	"action" text NOT NULL,
	"target" text NOT NULL,
	"date" date,
	"member_id" uuid,
	"before" jsonb,
	"after" jsonb,
	CONSTRAINT "meeting_changes_target" CHECK ("meeting_changes"."target" in ('week', 'presenter'))
);
--> statement-breakpoint
ALTER TABLE "meeting_changes" ADD CONSTRAINT "meeting_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_changes" ADD CONSTRAINT "meeting_changes_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_changes_at_index" ON "meeting_changes" USING btree ("at");--> statement-breakpoint
CREATE INDEX "meeting_changes_date_index" ON "meeting_changes" USING btree ("date");