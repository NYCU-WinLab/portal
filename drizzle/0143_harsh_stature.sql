CREATE TABLE "member_offboarding_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"offboarding_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_key" text NOT NULL,
	"label" text NOT NULL,
	"detail" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "member_offboarding_items_unique" UNIQUE("offboarding_id","kind","target_key"),
	CONSTRAINT "member_offboarding_items_kind" CHECK ("member_offboarding_items"."kind" in ('mail_group_remove', 'mail_group_add', 'door_card', 'presenter', 'ssh_grant', 'admin_role', 'group_manager', 'application_notifiee', 'project_group')),
	CONSTRAINT "member_offboarding_items_status" CHECK ("member_offboarding_items"."status" in ('pending', 'done', 'kept', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "member_offboarding_mail_rules" (
	"group_id" text PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_offboarding_mail_rules_action" CHECK ("member_offboarding_mail_rules"."action" in ('remove', 'add'))
);
--> statement-breakpoint
CREATE TABLE "member_offboardings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status_change_id" uuid,
	"target_keycloak_id" text NOT NULL,
	"target_user_id" uuid,
	"target_name" text NOT NULL,
	"target_username" text NOT NULL,
	"target_email" text,
	"started_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "member_status_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"via" text NOT NULL,
	"target_keycloak_id" text NOT NULL,
	"target_user_id" uuid,
	"target_name" text NOT NULL,
	"target_username" text NOT NULL,
	"before_status" text,
	"after_status" text NOT NULL,
	"before_cohort" integer,
	"after_cohort" integer,
	"note" text,
	"batch_id" uuid,
	"outcome" text NOT NULL,
	"error" text,
	CONSTRAINT "member_status_changes_via" CHECK ("member_status_changes"."via" in ('web', 'mcp', 'api')),
	CONSTRAINT "member_status_changes_before_status" CHECK ("member_status_changes"."before_status" is null or "member_status_changes"."before_status" in ('teacher', 'assistant', 'doctoral', 'master', 'undergrad', 'alumni')),
	CONSTRAINT "member_status_changes_after_status" CHECK ("member_status_changes"."after_status" in ('teacher', 'assistant', 'doctoral', 'master', 'undergrad', 'alumni')),
	CONSTRAINT "member_status_changes_before_cohort" CHECK ("member_status_changes"."before_cohort" is null or "member_status_changes"."before_cohort" between 1 and 999),
	CONSTRAINT "member_status_changes_after_cohort" CHECK ("member_status_changes"."after_cohort" is null or "member_status_changes"."after_cohort" between 1 and 999),
	CONSTRAINT "member_status_changes_note" CHECK ("member_status_changes"."note" is null or char_length("member_status_changes"."note") <= 200),
	CONSTRAINT "member_status_changes_outcome" CHECK ("member_status_changes"."outcome" in ('ok', 'partial', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "member_offboarding_items" ADD CONSTRAINT "member_offboarding_items_offboarding_id_member_offboardings_id_fk" FOREIGN KEY ("offboarding_id") REFERENCES "public"."member_offboardings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_offboarding_items" ADD CONSTRAINT "member_offboarding_items_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_offboarding_mail_rules" ADD CONSTRAINT "member_offboarding_mail_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_offboardings" ADD CONSTRAINT "member_offboardings_status_change_id_member_status_changes_id_fk" FOREIGN KEY ("status_change_id") REFERENCES "public"."member_status_changes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_offboardings" ADD CONSTRAINT "member_offboardings_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_offboardings" ADD CONSTRAINT "member_offboardings_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_status_changes" ADD CONSTRAINT "member_status_changes_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_status_changes" ADD CONSTRAINT "member_status_changes_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_offboarding_items_offboarding_id_index" ON "member_offboarding_items" USING btree ("offboarding_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_offboardings_open_target" ON "member_offboardings" USING btree ("target_keycloak_id") WHERE "member_offboardings"."completed_at" is null;--> statement-breakpoint
CREATE INDEX "member_offboardings_started_at_index" ON "member_offboardings" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "member_status_changes_at_index" ON "member_status_changes" USING btree ("at");--> statement-breakpoint
CREATE INDEX "member_status_changes_target_keycloak_id_index" ON "member_status_changes" USING btree ("target_keycloak_id");--> statement-breakpoint
CREATE INDEX "member_status_changes_batch_id_index" ON "member_status_changes" USING btree ("batch_id");