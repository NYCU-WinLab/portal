ALTER TABLE "lab_application_profiles" ALTER COLUMN "line_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "lab_application_profiles" ADD COLUMN "line_url" text;--> statement-breakpoint
ALTER TABLE "lab_application_profiles" ADD CONSTRAINT "lab_application_profiles_line_url" CHECK (line_url like 'https://line.me/ti/p/%' and char_length(line_url) <= 100);--> statement-breakpoint
ALTER TABLE "lab_application_profiles" ADD CONSTRAINT "lab_application_profiles_line_contact" CHECK (num_nonnulls(line_url, line_id) = 1);