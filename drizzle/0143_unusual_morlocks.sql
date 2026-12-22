CREATE TABLE "apns_widget_queue" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"due_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apns_devices" ADD COLUMN "widget_token" text;--> statement-breakpoint
ALTER TABLE "apns_devices" ADD COLUMN "widget_state" text;--> statement-breakpoint
ALTER TABLE "apns_devices" ADD COLUMN "widget_pushed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "apns_widget_queue" ADD CONSTRAINT "apns_widget_queue_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apns_devices" ADD CONSTRAINT "apns_devices_widgetToken_unique" UNIQUE("widget_token");