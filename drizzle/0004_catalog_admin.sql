CREATE TABLE "admin_sessions" (
	"hash" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_contributions" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "karaoke_versions_default_uq" ON "karaoke_versions" USING btree ("song_id") WHERE is_default;--> statement-breakpoint
CREATE UNIQUE INDEX "song_aliases_song_alias_uq" ON "song_aliases" USING btree ("song_id",lower("alias"));--> statement-breakpoint
CREATE UNIQUE INDEX "songs_title_artist_uq" ON "songs" USING btree (lower("title"),lower("artist"));--> statement-breakpoint
ALTER TABLE "catalog_contributions" ADD CONSTRAINT "catalog_contributions_status_ck" CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'));