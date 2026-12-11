CREATE TABLE "inbox_blocks" (
	"user_id" uuid NOT NULL,
	"blocked_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_blocks_user_id_blocked_id_pk" PRIMARY KEY("user_id","blocked_id")
);
--> statement-breakpoint
CREATE TABLE "inbox_held_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"author_id" uuid NOT NULL,
	"action" text NOT NULL,
	"input" jsonb NOT NULL,
	"client" text,
	"client_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_held_sends_action" CHECK ("inbox_held_sends"."action" in ('send_message', 'reply_inbox', 'create_task', 'update_task'))
);
--> statement-breakpoint
CREATE TABLE "inbox_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"hold_agent_sends" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbox_posts" ADD COLUMN "client_ref" text;--> statement-breakpoint
ALTER TABLE "inbox_blocks" ADD CONSTRAINT "inbox_blocks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_blocks" ADD CONSTRAINT "inbox_blocks_blocked_id_users_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_held_sends" ADD CONSTRAINT "inbox_held_sends_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD CONSTRAINT "inbox_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_held_sends_author_id_created_at_index" ON "inbox_held_sends" USING btree ("author_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_held_sends_client_ref" ON "inbox_held_sends" USING btree ("author_id","client_ref") WHERE "inbox_held_sends"."client_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_posts_client_ref" ON "inbox_posts" USING btree ("author_id","client_ref") WHERE "inbox_posts"."client_ref" is not null;