CREATE TABLE "agent_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "agent_keys_tokenHash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"handle" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "agents_handle_unique" UNIQUE("handle"),
	CONSTRAINT "agents_handle" CHECK ("agents"."handle" ~ '^[a-z][a-z0-9_-]{1,31}$'),
	CONSTRAINT "agents_name" CHECK (char_length("agents"."name") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "chat_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text,
	"topic" text,
	"group_slug" text,
	"dm_key" text,
	"last_seq" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "chat_channels_groupSlug_unique" UNIQUE("group_slug"),
	CONSTRAINT "chat_channels_dmKey_unique" UNIQUE("dm_key"),
	CONSTRAINT "chat_channels_kind" CHECK ("chat_channels"."kind" in ('public', 'private', 'dm')),
	CONSTRAINT "chat_channels_name" CHECK (("chat_channels"."kind" = 'dm') = ("chat_channels"."name" is null) and ("chat_channels"."name" is null or char_length("chat_channels"."name") between 1 and 80)),
	CONSTRAINT "chat_channels_dm_key" CHECK (("chat_channels"."kind" = 'dm') = ("chat_channels"."dm_key" is not null)),
	CONSTRAINT "chat_channels_topic" CHECK ("chat_channels"."topic" is null or char_length("chat_channels"."topic") <= 250)
);
--> statement-breakpoint
CREATE TABLE "chat_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"user_id" uuid,
	"agent_id" uuid,
	"role" text DEFAULT 'member' NOT NULL,
	"last_read_seq" bigint DEFAULT 0 NOT NULL,
	"notify" text DEFAULT 'all' NOT NULL,
	"hidden_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_members_one" CHECK (("chat_members"."user_id" is null) <> ("chat_members"."agent_id" is null)),
	CONSTRAINT "chat_members_role" CHECK ("chat_members"."role" in ('owner', 'member')),
	CONSTRAINT "chat_members_notify" CHECK ("chat_members"."notify" in ('all', 'mentions', 'none'))
);
--> statement-breakpoint
CREATE TABLE "chat_mentions" (
	"message_id" uuid NOT NULL,
	"user_id" uuid,
	"agent_id" uuid,
	CONSTRAINT "chat_mentions_one" CHECK (("chat_mentions"."user_id" is null) <> ("chat_mentions"."agent_id" is null))
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"thread_root_id" uuid,
	"thread_title" text,
	"author_user_id" uuid,
	"author_agent_id" uuid,
	"origin" text NOT NULL,
	"client" text,
	"body" text NOT NULL,
	"client_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "chat_messages_author" CHECK ("chat_messages"."author_user_id" is null or "chat_messages"."author_agent_id" is null),
	CONSTRAINT "chat_messages_origin" CHECK ("chat_messages"."origin" in ('human', 'agent')),
	CONSTRAINT "chat_messages_body" CHECK (char_length("chat_messages"."body") <= 5000 and ("chat_messages"."deleted_at" is not null or char_length("chat_messages"."body") >= 1)),
	CONSTRAINT "chat_messages_title" CHECK ("chat_messages"."thread_title" is null or ("chat_messages"."thread_root_id" is null and char_length("chat_messages"."thread_title") between 1 and 200))
);
--> statement-breakpoint
CREATE TABLE "chat_tasks" (
	"thread_root_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"due_on" date,
	"gitlab_url" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "chat_tasks_status" CHECK ("chat_tasks"."status" in ('open', 'doing', 'blocked', 'done', 'cancelled')),
	CONSTRAINT "chat_tasks_gitlab_url" CHECK ("chat_tasks"."gitlab_url" is null or "chat_tasks"."gitlab_url" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "chat_thread_follows" (
	"thread_root_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"last_read_seq" bigint DEFAULT 0 NOT NULL,
	"agent_seen_at" timestamp with time zone,
	"hidden_at" timestamp with time zone,
	CONSTRAINT "chat_thread_follows_thread_root_id_user_id_pk" PRIMARY KEY("thread_root_id","user_id"),
	CONSTRAINT "chat_thread_follows_role" CHECK ("chat_thread_follows"."role" in ('from', 'to', 'assignee', 'follower'))
);
--> statement-breakpoint
ALTER TABLE "agent_keys" ADD CONSTRAINT "agent_keys_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_keys" ADD CONSTRAINT "agent_keys_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agents" ADD CONSTRAINT "agents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_mentions" ADD CONSTRAINT "chat_mentions_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_mentions" ADD CONSTRAINT "chat_mentions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_mentions" ADD CONSTRAINT "chat_mentions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_thread_root_id_chat_messages_id_fk" FOREIGN KEY ("thread_root_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_author_agent_id_agents_id_fk" FOREIGN KEY ("author_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_tasks" ADD CONSTRAINT "chat_tasks_thread_root_id_chat_messages_id_fk" FOREIGN KEY ("thread_root_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_thread_follows" ADD CONSTRAINT "chat_thread_follows_thread_root_id_chat_messages_id_fk" FOREIGN KEY ("thread_root_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_thread_follows" ADD CONSTRAINT "chat_thread_follows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_keys_agent_id_index" ON "agent_keys" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agents_owner_id_index" ON "agents" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_members_user" ON "chat_members" USING btree ("channel_id","user_id") WHERE "chat_members"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_members_agent" ON "chat_members" USING btree ("channel_id","agent_id") WHERE "chat_members"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_members_user_id_index" ON "chat_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chat_members_agent_id_index" ON "chat_members" USING btree ("agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mentions_user" ON "chat_mentions" USING btree ("message_id","user_id") WHERE "chat_mentions"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_mentions_agent" ON "chat_mentions" USING btree ("message_id","agent_id") WHERE "chat_mentions"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_mentions_user_id_index" ON "chat_mentions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chat_mentions_agent_id_index" ON "chat_mentions" USING btree ("agent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_seq" ON "chat_messages" USING btree ("channel_id","seq");--> statement-breakpoint
CREATE INDEX "chat_messages_thread_root_id_seq_index" ON "chat_messages" USING btree ("thread_root_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_user_ref" ON "chat_messages" USING btree ("author_user_id","client_ref") WHERE "chat_messages"."client_ref" is not null and "chat_messages"."author_agent_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_messages_agent_ref" ON "chat_messages" USING btree ("author_agent_id","client_ref") WHERE "chat_messages"."client_ref" is not null;--> statement-breakpoint
CREATE INDEX "chat_thread_follows_user_id_index" ON "chat_thread_follows" USING btree ("user_id");