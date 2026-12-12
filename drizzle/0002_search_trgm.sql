CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "songs_title_trgm_idx" ON "songs" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "songs_artist_trgm_idx" ON "songs" USING gin ("artist" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "song_aliases_alias_trgm_idx" ON "song_aliases" USING gin ("alias" gin_trgm_ops);
