CREATE TABLE "cloud"."events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"actor_id" uuid,
	"node_id" uuid NOT NULL,
	"node_name" text NOT NULL,
	"space_id" uuid NOT NULL,
	"detail" text,
	CONSTRAINT "events_kind" CHECK ("cloud"."events"."kind" in ('upload', 'download', 'share', 'unshare', 'link_open', 'move', 'delete', 'restore'))
);
--> statement-breakpoint
ALTER TABLE "cloud"."events" ADD CONSTRAINT "events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_space_id_at_index" ON "cloud"."events" USING btree ("space_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "events_actor_id_at_index" ON "cloud"."events" USING btree ("actor_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "events_at_index" ON "cloud"."events" USING btree ("at");