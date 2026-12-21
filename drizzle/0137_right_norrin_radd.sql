CREATE TABLE "cloud"."texts" (
	"node_id" uuid PRIMARY KEY NOT NULL,
	"sha256" text NOT NULL,
	"state" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "texts_state" CHECK ("cloud"."texts"."state" in ('indexed', 'no_text', 'too_large', 'timeout', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "cloud"."texts" ADD CONSTRAINT "texts_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "cloud"."nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "texts_body_trgm" ON "cloud"."texts" USING gin ("body" gin_trgm_ops);