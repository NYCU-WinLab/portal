ALTER TABLE "agents" ADD COLUMN "is_primary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "agents_primary" ON "agents" USING btree ("owner_id") WHERE "agents"."is_primary";--> statement-breakpoint
-- Each member's first enabled agent is primary, and joins the direct messages the member is in, without posting or notifying (issue 515).
UPDATE "agents" SET "is_primary" = true WHERE "id" IN (SELECT DISTINCT ON ("owner_id") "id" FROM "agents" WHERE "disabled_at" IS NULL ORDER BY "owner_id", "created_at");--> statement-breakpoint
INSERT INTO "chat_members" ("channel_id", "agent_id", "last_read_seq") SELECT c."id", a."id", c."last_seq" FROM "agents" a JOIN "chat_members" m ON m."user_id" = a."owner_id" JOIN "chat_channels" c ON c."id" = m."channel_id" AND c."kind" = 'dm' WHERE a."is_primary" ON CONFLICT DO NOTHING;
