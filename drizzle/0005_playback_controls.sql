ALTER TABLE "playback" ADD COLUMN "volume" smallint DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "playback" ADD COLUMN "muted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "playback" ADD COLUMN "buffering" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "playback" ADD CONSTRAINT "playback_volume_ck" CHECK (volume BETWEEN 0 AND 100);