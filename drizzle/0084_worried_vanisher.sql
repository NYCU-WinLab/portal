ALTER TABLE "expenses" ADD COLUMN "service" text;--> statement-breakpoint
CREATE INDEX "expenses_service_index" ON "expenses" USING btree ("service");--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_service" CHECK ("expenses"."service" in ('claude_teams', 'claude_max', 'openai', 'chatgpt', 'openrouter', 'cursor', 'google_cloud', 'google_workspace'));--> statement-breakpoint
-- Fills the service of the expenses already recorded by how their name
-- starts, the rule guessService in lib/receipts.ts uses for new ones.
UPDATE "expenses" SET "service" = CASE
  WHEN lower(btrim("item")) LIKE 'claude max%' THEN 'claude_max'
  WHEN lower(btrim("item")) LIKE 'claude%' THEN 'claude_teams'
  WHEN lower(btrim("item")) LIKE 'chatgpt%' THEN 'chatgpt'
  WHEN lower(btrim("item")) LIKE 'openai%' THEN 'openai'
  WHEN lower(btrim("item")) LIKE 'openrouter%' THEN 'openrouter'
  WHEN lower(btrim("item")) LIKE 'cursor%' THEN 'cursor'
  WHEN lower(btrim("item")) LIKE 'google cloud%' OR lower(btrim("item")) LIKE 'gcp%' THEN 'google_cloud'
  WHEN lower(btrim("item")) LIKE 'google workspace%' THEN 'google_workspace'
END WHERE "service" IS NULL;
