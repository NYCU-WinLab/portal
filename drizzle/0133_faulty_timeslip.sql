CREATE TABLE "cloud"."access_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"user_id" uuid,
	"link_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_events_kind" CHECK ("cloud"."access_events"."kind" in ('download', 'link_open', 'link_download'))
);
--> statement-breakpoint
CREATE INDEX "access_events_user_id_created_at_index" ON "cloud"."access_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "access_events_link_id_created_at_index" ON "cloud"."access_events" USING btree ("link_id","created_at");--> statement-breakpoint
CREATE INDEX "access_events_created_at_index" ON "cloud"."access_events" USING btree ("created_at");