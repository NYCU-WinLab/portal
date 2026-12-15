CREATE TABLE "chat_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"room" text NOT NULL,
	"message_id" uuid,
	"started_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"in_call" text[] DEFAULT '{}'::text[] NOT NULL,
	"joined" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"declined_by" uuid,
	CONSTRAINT "chat_calls_room_unique" UNIQUE("room"),
	CONSTRAINT "chat_calls_messageId_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "chat_calls" ADD CONSTRAINT "chat_calls_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_calls" ADD CONSTRAINT "chat_calls_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_calls" ADD CONSTRAINT "chat_calls_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_calls" ADD CONSTRAINT "chat_calls_declined_by_users_id_fk" FOREIGN KEY ("declined_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_calls_open" ON "chat_calls" USING btree ("channel_id") WHERE "chat_calls"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "chat_calls_channel_id_started_at_index" ON "chat_calls" USING btree ("channel_id","started_at");