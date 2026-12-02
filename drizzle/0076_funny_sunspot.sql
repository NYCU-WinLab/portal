CREATE TABLE "stanny_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"room" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "stanny_sessions_tokenHash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "stanny_sessions" ADD CONSTRAINT "stanny_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stanny_sessions_user_id_index" ON "stanny_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stanny_sessions_one_live" ON "stanny_sessions" USING btree ("user_id") WHERE "stanny_sessions"."revoked_at" is null;--> statement-breakpoint
-- Launch: pin Stanny on every member home page once. A member can unpin it.
INSERT INTO "home_pins" ("user_id", "service") SELECT "id", 'stanny' FROM "users" ON CONFLICT DO NOTHING;
