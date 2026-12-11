CREATE TABLE "member_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"alias" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_aliases_alias_shape" CHECK ("member_aliases"."alias" = btrim("member_aliases"."alias") and char_length("member_aliases"."alias") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "member_aliases" ADD CONSTRAINT "member_aliases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_aliases" ADD CONSTRAINT "member_aliases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "member_aliases_alias" ON "member_aliases" USING btree (lower("alias"));--> statement-breakpoint
CREATE INDEX "member_aliases_user_id_index" ON "member_aliases" USING btree ("user_id");--> statement-breakpoint
-- The first aliases, confirmed by Loki in issue 462. A member who has not
-- signed in to the portal yet is skipped.
INSERT INTO "member_aliases" ("user_id", "alias")
SELECT "users"."id", "seed"."alias"
FROM (VALUES
	('zyx1121', 'zyx'),
	('hyc1014', 'redycc'),
	('hsiuya', 'cindy'),
	('lms025187', 'mike'),
	('tim7179', 'tim'),
	('timsu92', 'timmy'),
	('n0ball', '球球')
) AS "seed" ("username", "alias")
JOIN "users" ON "users"."username" = "seed"."username"
ON CONFLICT DO NOTHING;
