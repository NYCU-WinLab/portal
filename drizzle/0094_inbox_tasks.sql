CREATE TABLE "inbox_tasks" (
	"thread_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"due_on" date,
	"gitlab_url" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "inbox_tasks_status" CHECK ("inbox_tasks"."status" in ('open', 'doing', 'blocked', 'done', 'cancelled')),
	CONSTRAINT "inbox_tasks_gitlab_url" CHECK ("inbox_tasks"."gitlab_url" is null or "inbox_tasks"."gitlab_url" like 'https://%')
);
--> statement-breakpoint
ALTER TABLE "inbox_tasks" ADD CONSTRAINT "inbox_tasks_thread_id_inbox_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."inbox_threads"("id") ON DELETE cascade ON UPDATE no action;