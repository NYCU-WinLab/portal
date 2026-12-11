CREATE TABLE "lab_application_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text,
	"token_hash" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by_application_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"submit_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lab_application_invites_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "lab_application_invites_token_hash" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "lab_application_invites_name" CHECK (char_length(name) between 1 and 64),
	CONSTRAINT "lab_application_invites_expiry" CHECK ("lab_application_invites"."expires_at" > "lab_application_invites"."created_at"),
	CONSTRAINT "lab_application_invites_submit_count" CHECK ("lab_application_invites"."submit_count" >= 0),
	CONSTRAINT "lab_application_invites_not_both" CHECK ("lab_application_invites"."used_at" is null or "lab_application_invites"."revoked_at" is null)
);
--> statement-breakpoint
ALTER TABLE "lab_applications" ADD COLUMN "invite_id" uuid;--> statement-breakpoint
ALTER TABLE "lab_application_invites" ADD CONSTRAINT "lab_application_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_application_invites" ADD CONSTRAINT "lab_application_invites_used_by_application_id_lab_applications_id_fk" FOREIGN KEY ("used_by_application_id") REFERENCES "public"."lab_applications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_application_invites" ADD CONSTRAINT "lab_application_invites_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lab_application_invites_unused_expiry" ON "lab_application_invites" USING btree ("expires_at") WHERE "lab_application_invites"."used_at" is null;--> statement-breakpoint
CREATE INDEX "lab_application_invites_created" ON "lab_application_invites" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "lab_applications" ADD CONSTRAINT "lab_applications_invite_id_lab_application_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."lab_application_invites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lab_applications_invite" ON "lab_applications" USING btree ("invite_id") WHERE "lab_applications"."invite_id" is not null;