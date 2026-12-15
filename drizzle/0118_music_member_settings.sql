CREATE TABLE "music_member_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"show_everywhere" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "music_member_settings" ADD CONSTRAINT "music_member_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;