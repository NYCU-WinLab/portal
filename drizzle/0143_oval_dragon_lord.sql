CREATE TABLE "agent_ssh" (
	"agent_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"source_addresses" text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_ssh_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"key_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"owner" text,
	"services" text[] NOT NULL,
	"source_addresses" text[] NOT NULL,
	"public_key_hash" text,
	"valid_after" timestamp with time zone,
	"valid_before" timestamp with time zone,
	CONSTRAINT "agent_ssh_certificates_status" CHECK ("agent_ssh_certificates"."status" in ('pending', 'authorized', 'issued', 'refused'))
);
--> statement-breakpoint
CREATE TABLE "agent_ssh_services" (
	"agent_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	CONSTRAINT "agent_ssh_services_agent_id_service_id_pk" PRIMARY KEY("agent_id","service_id")
);
--> statement-breakpoint
ALTER TABLE "agent_ssh" ADD CONSTRAINT "agent_ssh_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_ssh_certificates" ADD CONSTRAINT "agent_ssh_certificates_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_ssh_certificates" ADD CONSTRAINT "agent_ssh_certificates_key_id_agent_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."agent_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_ssh_services" ADD CONSTRAINT "agent_ssh_services_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_ssh_services" ADD CONSTRAINT "agent_ssh_services_service_id_ssh_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."ssh_services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_ssh_certificates_agent_id_at_index" ON "agent_ssh_certificates" USING btree ("agent_id","at");--> statement-breakpoint
CREATE INDEX "agent_ssh_services_service_id_index" ON "agent_ssh_services" USING btree ("service_id");