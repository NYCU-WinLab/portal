CREATE TABLE "inbox_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"origin" text NOT NULL,
	"client" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_posts_origin" CHECK ("inbox_posts"."origin" in ('human', 'agent')),
	CONSTRAINT "inbox_posts_body" CHECK (char_length("inbox_posts"."body") between 1 and 5000)
);
--> statement-breakpoint
CREATE TABLE "inbox_recipients" (
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"read_at" timestamp with time zone,
	"agent_seen_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	CONSTRAINT "inbox_recipients_thread_id_user_id_pk" PRIMARY KEY("thread_id","user_id"),
	CONSTRAINT "inbox_recipients_role" CHECK ("inbox_recipients"."role" in ('from', 'to', 'assignee'))
);
--> statement-breakpoint
CREATE TABLE "inbox_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'message' NOT NULL,
	"subject" text NOT NULL,
	"group_slug" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_post_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_threads_kind" CHECK ("inbox_threads"."kind" in ('message', 'task')),
	CONSTRAINT "inbox_threads_subject" CHECK (char_length("inbox_threads"."subject") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "inbox_posts" ADD CONSTRAINT "inbox_posts_thread_id_inbox_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."inbox_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_posts" ADD CONSTRAINT "inbox_posts_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_recipients" ADD CONSTRAINT "inbox_recipients_thread_id_inbox_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."inbox_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_recipients" ADD CONSTRAINT "inbox_recipients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_threads" ADD CONSTRAINT "inbox_threads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_posts_thread_id_created_at_index" ON "inbox_posts" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "inbox_recipients_user_id_index" ON "inbox_recipients" USING btree ("user_id");