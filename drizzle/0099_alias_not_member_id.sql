-- A member id is never an alias.
DELETE FROM "member_aliases" WHERE "alias" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';--> statement-breakpoint
ALTER TABLE "member_aliases" DROP CONSTRAINT "member_aliases_alias_shape";--> statement-breakpoint
ALTER TABLE "member_aliases" ADD CONSTRAINT "member_aliases_alias_shape" CHECK ("member_aliases"."alias" = btrim("member_aliases"."alias") and char_length("member_aliases"."alias") between 1 and 40 and "member_aliases"."alias" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');