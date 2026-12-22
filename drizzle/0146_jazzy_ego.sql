CREATE TABLE "ssh_ca_services" (
	"ca_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	CONSTRAINT "ssh_ca_services_ca_id_service_id_pk" PRIMARY KEY("ca_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "ssh_cas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"type" text NOT NULL,
	"blob" text NOT NULL,
	"fingerprint" text NOT NULL,
	"principals" text[] NOT NULL,
	"source_addresses" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	CONSTRAINT "ssh_cas_limited" CHECK (cardinality("ssh_cas"."principals") > 0 and cardinality("ssh_cas"."source_addresses") > 0),
	CONSTRAINT "ssh_cas_expires" CHECK (("ssh_cas"."confirmed_at" is null) = ("ssh_cas"."expires_at" is null))
);
--> statement-breakpoint
ALTER TABLE "ssh_key_changes" DROP CONSTRAINT "ssh_key_changes_action";--> statement-breakpoint
ALTER TABLE "ssh_key_changes" ADD COLUMN "detail" text;--> statement-breakpoint
ALTER TABLE "ssh_ca_services" ADD CONSTRAINT "ssh_ca_services_ca_id_ssh_cas_id_fk" FOREIGN KEY ("ca_id") REFERENCES "public"."ssh_cas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ssh_ca_services" ADD CONSTRAINT "ssh_ca_services_service_id_ssh_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."ssh_services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ssh_cas" ADD CONSTRAINT "ssh_cas_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ssh_ca_services_service_id_index" ON "ssh_ca_services" USING btree ("service_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ssh_cas_confirmed" ON "ssh_cas" USING btree ("fingerprint") WHERE "ssh_cas"."confirmed_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "ssh_cas_waiting" ON "ssh_cas" USING btree ("user_id","fingerprint") WHERE "ssh_cas"."confirmed_at" is null;--> statement-breakpoint
CREATE INDEX "ssh_cas_user_id_index" ON "ssh_cas" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "ssh_key_changes" ADD CONSTRAINT "ssh_key_changes_action" CHECK ("ssh_key_changes"."action" in ('add_key', 'delete_key', 'use_key', 'unuse_key', 'create_service', 'delete_service', 'rotate_service', 'grant', 'revoke', 'request_ca', 'add_ca', 'change_ca', 'restore_ca', 'delete_ca'));