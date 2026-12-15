CREATE TABLE "stanny_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"level" text NOT NULL,
	"key" text NOT NULL,
	"text" text NOT NULL,
	"rolled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "stanny_digests_level" CHECK ("stanny_digests"."level" in ('week', 'month')),
	CONSTRAINT "stanny_digests_key" CHECK (("stanny_digests"."level" = 'week' and "stanny_digests"."key" ~ '^\d{4}-\d{2}-\d{2}$') or ("stanny_digests"."level" = 'month' and "stanny_digests"."key" ~ '^\d{4}-\d{2}$')),
	CONSTRAINT "stanny_digests_text" CHECK (char_length("stanny_digests"."text") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "stanny_episodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"surface" text NOT NULL,
	"summary" text NOT NULL,
	"day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stanny_episodes_surface" CHECK ("stanny_episodes"."surface" in ('voice', 'dm')),
	CONSTRAINT "stanny_episodes_summary" CHECK (char_length("stanny_episodes"."summary") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "stanny_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"fact" text NOT NULL,
	"importance" smallint DEFAULT 3 NOT NULL,
	"public" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stanny_facts_fact" CHECK (char_length("stanny_facts"."fact") between 1 and 300),
	CONSTRAINT "stanny_facts_importance" CHECK ("stanny_facts"."importance" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "stanny_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"reflection" text,
	"reflected_at" timestamp with time zone,
	"bond" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stanny_usage" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"surface" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"usd" numeric(12, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stanny_sessions" ADD COLUMN "surface" text DEFAULT 'voice' NOT NULL;--> statement-breakpoint
ALTER TABLE "stanny_sessions" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "stanny_digests" ADD CONSTRAINT "stanny_digests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stanny_episodes" ADD CONSTRAINT "stanny_episodes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stanny_facts" ADD CONSTRAINT "stanny_facts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stanny_profiles" ADD CONSTRAINT "stanny_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stanny_usage" ADD CONSTRAINT "stanny_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stanny_digests_user_id_level_key_index" ON "stanny_digests" USING btree ("user_id","level","key");--> statement-breakpoint
CREATE INDEX "stanny_episodes_user_id_day_index" ON "stanny_episodes" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "stanny_facts_user_id_index" ON "stanny_facts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "stanny_facts_public" ON "stanny_facts" USING btree ("created_at") WHERE "stanny_facts"."public";--> statement-breakpoint
CREATE INDEX "stanny_usage_created_at_index" ON "stanny_usage" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "stanny_usage_user_id_created_at_index" ON "stanny_usage" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "stanny_sessions" ADD CONSTRAINT "stanny_sessions_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stanny_sessions" ADD CONSTRAINT "stanny_sessions_surface" CHECK ("stanny_sessions"."surface" in ('voice', 'dm', 'channel', 'meeting'));