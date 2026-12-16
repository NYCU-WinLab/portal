CREATE TABLE "chat_poll_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "chat_poll_options_messageId_position_unique" UNIQUE("message_id","position"),
	CONSTRAINT "chat_poll_options_text" CHECK (char_length("chat_poll_options"."text") between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "chat_poll_votes" (
	"option_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_poll_votes_option_id_user_id_pk" PRIMARY KEY("option_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "chat_polls" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"multiple" boolean NOT NULL,
	"closes_at" timestamp with time zone,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "inbox_events" DROP CONSTRAINT "inbox_events_type";--> statement-breakpoint
ALTER TABLE "chat_poll_options" ADD CONSTRAINT "chat_poll_options_message_id_chat_polls_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_polls"("message_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_poll_votes" ADD CONSTRAINT "chat_poll_votes_option_id_chat_poll_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."chat_poll_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_poll_votes" ADD CONSTRAINT "chat_poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_polls" ADD CONSTRAINT "chat_polls_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_poll_votes_user_id_index" ON "chat_poll_votes" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_type" CHECK ("inbox_events"."type" in ('inbox.post.created', 'inbox.task.assigned', 'inbox.task.updated', 'inbox.test', 'chat.message.created', 'chat.message.updated', 'chat.reaction.updated', 'chat.poll.updated', 'chat.read', 'chat.channel.updated', 'chat.task.updated', 'owner.task.assigned', 'owner.mentioned', 'owner.direct_message', 'agent.mentioned', 'agent.direct_message', 'owner.announcement'));