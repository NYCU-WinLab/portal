CREATE TABLE "gallery_photo_label_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"photo_id" uuid NOT NULL,
	"description" text,
	"tags" text[] NOT NULL,
	"edited_by" uuid,
	"edited_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gallery_photo_labels" (
	"photo_id" uuid PRIMARY KEY NOT NULL,
	"auto_description" text,
	"auto_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"auto_model" text,
	"auto_at" timestamp with time zone,
	"description" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"edited_by" uuid,
	"edited_at" timestamp with time zone,
	"text_vector" real[],
	"text_vector_of" text
);
--> statement-breakpoint
ALTER TABLE "gallery_photo_label_revisions" ADD CONSTRAINT "gallery_photo_label_revisions_photo_id_gallery_photos_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."gallery_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photo_label_revisions" ADD CONSTRAINT "gallery_photo_label_revisions_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photo_labels" ADD CONSTRAINT "gallery_photo_labels_photo_id_gallery_photos_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."gallery_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photo_labels" ADD CONSTRAINT "gallery_photo_labels_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gallery_photo_label_revisions_photo" ON "gallery_photo_label_revisions" USING btree ("photo_id","edited_at");