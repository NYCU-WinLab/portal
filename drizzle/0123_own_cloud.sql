CREATE SCHEMA "cloud";
--> statement-breakpoint
CREATE TABLE "cloud"."links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "links_nodeId_unique" UNIQUE("node_id")
);
--> statement-breakpoint
CREATE TABLE "cloud"."nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid NOT NULL,
	"parent_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"object_id" text,
	"size" bigint DEFAULT 0 NOT NULL,
	"sha256" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"trashed_at" timestamp with time zone,
	CONSTRAINT "nodes_objectId_unique" UNIQUE("object_id"),
	CONSTRAINT "nodes_kind" CHECK ("cloud"."nodes"."kind" in ('folder', 'file')),
	CONSTRAINT "nodes_name_length" CHECK (char_length("cloud"."nodes"."name") between 1 and 255),
	CONSTRAINT "nodes_object" CHECK (("cloud"."nodes"."kind" = 'file') = ("cloud"."nodes"."object_id" is not null and "cloud"."nodes"."sha256" is not null))
);
--> statement-breakpoint
CREATE TABLE "cloud"."shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" uuid NOT NULL,
	"user_id" uuid,
	"group_id" text,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shares_user" UNIQUE("node_id","user_id"),
	CONSTRAINT "shares_group" UNIQUE("node_id","group_id"),
	CONSTRAINT "shares_role" CHECK ("cloud"."shares"."role" in ('viewer', 'editor')),
	CONSTRAINT "shares_who" CHECK (("cloud"."shares"."user_id" is null) <> ("cloud"."shares"."group_id" is null))
);
--> statement-breakpoint
CREATE TABLE "cloud"."spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"group_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spaces_userId_unique" UNIQUE("user_id"),
	CONSTRAINT "spaces_groupId_unique" UNIQUE("group_id"),
	CONSTRAINT "spaces_whose" CHECK (("cloud"."spaces"."user_id" is null) <> ("cloud"."spaces"."group_id" is null))
);
--> statement-breakpoint
CREATE TABLE "cloud"."uploads" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"size" bigint NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uploads_id" CHECK ("cloud"."uploads"."id" ~ '^[0-9a-f]{32}$')
);
--> statement-breakpoint
CREATE TABLE "cloud"."warnings" (
	"key" text PRIMARY KEY NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cloud"."links" ADD CONSTRAINT "links_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "cloud"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."nodes" ADD CONSTRAINT "nodes_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "cloud"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."nodes" ADD CONSTRAINT "nodes_parent_id_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cloud"."nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."nodes" ADD CONSTRAINT "nodes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."shares" ADD CONSTRAINT "shares_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "cloud"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."shares" ADD CONSTRAINT "shares_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."spaces" ADD CONSTRAINT "spaces_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."uploads" ADD CONSTRAINT "uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."uploads" ADD CONSTRAINT "uploads_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "cloud"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloud"."uploads" ADD CONSTRAINT "uploads_parent_id_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "cloud"."nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "nodes_name" ON "cloud"."nodes" USING btree (coalesce("parent_id", "space_id"),lower("name")) WHERE "cloud"."nodes"."trashed_at" is null;--> statement-breakpoint
CREATE INDEX "nodes_parent_id_index" ON "cloud"."nodes" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "nodes_space_id_index" ON "cloud"."nodes" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "shares_user_id_index" ON "cloud"."shares" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "shares_group_id_index" ON "cloud"."shares" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "uploads_space_id_index" ON "cloud"."uploads" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "uploads_parent_id_index" ON "cloud"."uploads" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "uploads_expires_at_index" ON "cloud"."uploads" USING btree ("expires_at");