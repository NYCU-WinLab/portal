CREATE TABLE "apns_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"voip_token" text,
	"server" text NOT NULL,
	"device" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_success_at" timestamp with time zone,
	CONSTRAINT "apns_devices_token_unique" UNIQUE("token"),
	CONSTRAINT "apns_devices_voipToken_unique" UNIQUE("voip_token"),
	CONSTRAINT "apns_devices_server" CHECK ("apns_devices"."server" in ('sandbox', 'production'))
);
--> statement-breakpoint
ALTER TABLE "apns_devices" ADD CONSTRAINT "apns_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apns_devices_user_id_index" ON "apns_devices" USING btree ("user_id");