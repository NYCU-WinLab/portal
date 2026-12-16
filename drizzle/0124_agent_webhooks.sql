ALTER TABLE "inbox_webhooks" DROP CONSTRAINT "inbox_webhooks_pkey";--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ADD COLUMN "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ADD CONSTRAINT "inbox_webhooks_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ADD CONSTRAINT "inbox_webhooks_userId_unique" UNIQUE("user_id");--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ADD CONSTRAINT "inbox_webhooks_agentId_unique" UNIQUE("agent_id");--> statement-breakpoint
ALTER TABLE "inbox_webhooks" ADD CONSTRAINT "inbox_webhooks_one" CHECK (("inbox_webhooks"."user_id" is null) <> ("inbox_webhooks"."agent_id" is null));