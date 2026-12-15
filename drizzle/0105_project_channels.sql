ALTER TABLE "chat_channels" ADD COLUMN "keycloak_group_id" text;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_keycloakGroupId_unique" UNIQUE("keycloak_group_id");