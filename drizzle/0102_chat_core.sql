ALTER TABLE "inbox_events" DROP CONSTRAINT "inbox_events_type";--> statement-breakpoint
ALTER TABLE "inbox_held_sends" DROP CONSTRAINT "inbox_held_sends_action";--> statement-breakpoint
ALTER TABLE "inbox_events" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD COLUMN "message_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_held_sends" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_held_sends" ADD CONSTRAINT "inbox_held_sends_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_events_agent_id_id_index" ON "inbox_events" USING btree ("agent_id","id");--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_one" CHECK (("inbox_events"."user_id" is null) <> ("inbox_events"."agent_id" is null));--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_type" CHECK ("inbox_events"."type" in ('inbox.post.created', 'inbox.task.assigned', 'inbox.task.updated', 'inbox.test', 'chat.message.created', 'chat.message.updated', 'chat.read', 'chat.channel.updated', 'chat.task.updated'));--> statement-breakpoint
ALTER TABLE "inbox_held_sends" ADD CONSTRAINT "inbox_held_sends_action" CHECK ("inbox_held_sends"."action" in ('send_message', 'reply_inbox', 'create_task', 'update_task', 'send_chat_message'));