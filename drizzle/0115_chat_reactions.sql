CREATE TABLE "chat_reactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" uuid,
	"agent_id" uuid,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_reactions_one" CHECK (("chat_reactions"."user_id" is null) <> ("chat_reactions"."agent_id" is null)),
	CONSTRAINT "chat_reactions_emoji" CHECK (char_length("chat_reactions"."emoji") between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "inbox_events" DROP CONSTRAINT "inbox_events_type";--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reactions" ADD CONSTRAINT "chat_reactions_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_reactions_user" ON "chat_reactions" USING btree ("message_id","user_id","emoji") WHERE "chat_reactions"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_reactions_agent" ON "chat_reactions" USING btree ("message_id","agent_id","emoji") WHERE "chat_reactions"."agent_id" is not null;--> statement-breakpoint
CREATE INDEX "chat_reactions_user_id_index" ON "chat_reactions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chat_reactions_agent_id_index" ON "chat_reactions" USING btree ("agent_id");--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_type" CHECK ("inbox_events"."type" in ('inbox.post.created', 'inbox.task.assigned', 'inbox.task.updated', 'inbox.test', 'chat.message.created', 'chat.message.updated', 'chat.reaction.updated', 'chat.read', 'chat.channel.updated', 'chat.task.updated', 'owner.task.assigned', 'owner.mentioned', 'owner.direct_message', 'agent.mentioned', 'agent.direct_message', 'owner.announcement'));