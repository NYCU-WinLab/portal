CREATE TABLE "wiki_hidden_mentions" (
	"page_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wiki_hidden_mentions_page_id_member_id_pk" PRIMARY KEY("page_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "wiki_links" (
	"page_id" uuid NOT NULL,
	"target" text NOT NULL,
	CONSTRAINT "wiki_links_page_id_target_pk" PRIMARY KEY("page_id","target")
);
--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD COLUMN "member_id" uuid;--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD COLUMN "happened_on" date;--> statement-breakpoint
ALTER TABLE "wiki_hidden_mentions" ADD CONSTRAINT "wiki_hidden_mentions_page_id_wiki_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."wiki_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wiki_hidden_mentions" ADD CONSTRAINT "wiki_hidden_mentions_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wiki_links" ADD CONSTRAINT "wiki_links_page_id_wiki_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."wiki_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wiki_links_target_index" ON "wiki_links" USING btree ("target");--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD CONSTRAINT "wiki_pages_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wiki_pages_happened_on_index" ON "wiki_pages" USING btree ("happened_on");--> statement-breakpoint
ALTER TABLE "wiki_pages" ADD CONSTRAINT "wiki_pages_memberId_unique" UNIQUE("member_id");