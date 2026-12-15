CREATE TABLE "agent_threads" (
	"agent_id" uuid NOT NULL,
	"thread_root_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_threads_agent_id_thread_root_id_pk" PRIMARY KEY("agent_id","thread_root_id")
);
--> statement-breakpoint
ALTER TABLE "inbox_events" DROP CONSTRAINT "inbox_events_type";--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD COLUMN "agent_tasks" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD COLUMN "agent_mentions" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD COLUMN "agent_messages" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_thread_root_id_chat_messages_id_fk" FOREIGN KEY ("thread_root_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_events" ADD CONSTRAINT "inbox_events_type" CHECK ("inbox_events"."type" in ('inbox.post.created', 'inbox.task.assigned', 'inbox.task.updated', 'inbox.test', 'chat.message.created', 'chat.message.updated', 'chat.read', 'chat.channel.updated', 'chat.task.updated', 'owner.task.assigned', 'owner.mentioned', 'owner.direct_message', 'agent.mentioned', 'agent.direct_message'));