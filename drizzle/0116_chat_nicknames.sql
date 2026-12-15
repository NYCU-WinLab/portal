CREATE TABLE "chat_nicknames" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"user_id" uuid,
	"agent_id" uuid,
	"nickname" text NOT NULL,
	"nickname_key" text NOT NULL,
	"set_by" uuid,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_nicknames_one" CHECK (("chat_nicknames"."user_id" is null) <> ("chat_nicknames"."agent_id" is null)),
	CONSTRAINT "chat_nicknames_nickname" CHECK (char_length("chat_nicknames"."nickname") between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "system" text;--> statement-breakpoint
ALTER TABLE "chat_nicknames" ADD CONSTRAINT "chat_nicknames_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_nicknames" ADD CONSTRAINT "chat_nicknames_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_nicknames" ADD CONSTRAINT "chat_nicknames_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_nicknames" ADD CONSTRAINT "chat_nicknames_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_nicknames_user" ON "chat_nicknames" USING btree ("channel_id","user_id") WHERE "chat_nicknames"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_nicknames_agent" ON "chat_nicknames" USING btree ("channel_id","agent_id") WHERE "chat_nicknames"."agent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_nicknames_key" ON "chat_nicknames" USING btree ("channel_id","nickname_key");--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_system" CHECK ("chat_messages"."system" in ('nickname'));