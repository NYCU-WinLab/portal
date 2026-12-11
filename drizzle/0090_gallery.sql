CREATE TABLE "gallery_face_scans" (
	"photo_id" uuid PRIMARY KEY NOT NULL,
	"face_count" integer NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gallery_faces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"photo_id" uuid NOT NULL,
	"box" real[] NOT NULL,
	"score" real NOT NULL,
	"vector" real[] NOT NULL,
	"member_id" uuid,
	"labeled_by" text,
	"labeled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gallery_faces_labeled_by" CHECK (labeled_by in ('admin', 'auto'))
);
--> statement-breakpoint
CREATE TABLE "gallery_photo_reactions" (
	"photo_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reaction" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gallery_photo_reactions_photo_id_user_id_pk" PRIMARY KEY("photo_id","user_id"),
	CONSTRAINT "gallery_photo_reactions_known" CHECK (reaction in ('like', 'love', 'haha', 'wow', 'sad', 'angry', 'point', 'cheers'))
);
--> statement-breakpoint
CREATE TABLE "gallery_photo_vectors" (
	"photo_id" uuid PRIMARY KEY NOT NULL,
	"image" real[] NOT NULL,
	"name" real[] NOT NULL,
	"name_text" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gallery_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"uploader_id" uuid,
	"media_type" text NOT NULL,
	"original" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"duration_seconds" real,
	"sequence_id" uuid,
	"sequence_index" integer DEFAULT 0 NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gallery_photos_media_type" CHECK (media_type in ('image', 'video'))
);
--> statement-breakpoint
ALTER TABLE "admins" DROP CONSTRAINT "admins_app_known";--> statement-breakpoint
ALTER TABLE "gallery_face_scans" ADD CONSTRAINT "gallery_face_scans_photo_id_gallery_photos_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."gallery_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_faces" ADD CONSTRAINT "gallery_faces_photo_id_gallery_photos_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."gallery_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_faces" ADD CONSTRAINT "gallery_faces_member_id_users_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photo_reactions" ADD CONSTRAINT "gallery_photo_reactions_photo_id_gallery_photos_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."gallery_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photo_reactions" ADD CONSTRAINT "gallery_photo_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photo_vectors" ADD CONSTRAINT "gallery_photo_vectors_photo_id_gallery_photos_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."gallery_photos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gallery_photos" ADD CONSTRAINT "gallery_photos_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gallery_faces_photo" ON "gallery_faces" USING btree ("photo_id");--> statement-breakpoint
CREATE INDEX "gallery_faces_member" ON "gallery_faces" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "gallery_photos_taken_at" ON "gallery_photos" USING btree ("taken_at");--> statement-breakpoint
CREATE INDEX "gallery_photos_sequence" ON "gallery_photos" USING btree ("sequence_id","sequence_index");--> statement-breakpoint
CREATE INDEX "gallery_photos_uploader" ON "gallery_photos" USING btree ("uploader_id");--> statement-breakpoint
ALTER TABLE "admins" ADD CONSTRAINT "admins_app_known" CHECK (app in ('portal', 'bento', 'meetings', 'receipts', 'reimburse', 'trip', 'door', 'assets', 'accounts', 'gallery'));