CREATE TABLE "cloud"."drive_passwords" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "drive_passwords_tokenHash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "cloud"."uploads" ADD COLUMN "replace" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cloud"."drive_passwords" ADD CONSTRAINT "drive_passwords_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drive_passwords_user_id_index" ON "cloud"."drive_passwords" USING btree ("user_id");