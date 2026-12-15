CREATE TABLE "wiki_categories" (
	"slug" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"emoji" text NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wiki_categories_title_unique" UNIQUE("title")
);
--> statement-breakpoint
ALTER TABLE "wiki_categories" ADD CONSTRAINT "wiki_categories_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- The 12 categories the wiki had in code, in the same order. The four that
-- carry a member, a day or the timeline are system categories.
INSERT INTO "wiki_categories" ("slug", "title", "emoji", "order", "system") VALUES
  ('start', '新成員入門', '🌱', 1, false),
  ('life', '日常', '☕', 2, false),
  ('writing', '寫作與簡報', '📊', 3, false),
  ('research', '研究與設備', '🔬', 4, false),
  ('projects', '計畫', '📌', 5, false),
  ('infra', '機房與 Carrel', '🗄️', 6, false),
  ('graduation', '畢業', '🎓', 7, false),
  ('tools', '好東西', '🎁', 8, false),
  ('people', '人物', '🙋', 9, true),
  ('events', '事件', '🎉', 10, true),
  ('places', '地點', '📍', 11, true),
  ('lore', '梗', '📜', 12, true);--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD CONSTRAINT "wiki_pages_category_wiki_categories_slug_fk" FOREIGN KEY ("category") REFERENCES "public"."wiki_categories"("slug") ON DELETE restrict ON UPDATE no action;