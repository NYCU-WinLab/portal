ALTER TABLE "cloud"."spaces" ADD COLUMN "member_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "cloud"."spaces" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "cloud"."spaces" ADD COLUMN "quota_bytes" bigint;--> statement-breakpoint
ALTER TABLE "cloud"."spaces" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cloud"."spaces" ADD COLUMN "archived_by" uuid;--> statement-breakpoint
ALTER TABLE "cloud"."spaces" ADD CONSTRAINT "spaces_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;