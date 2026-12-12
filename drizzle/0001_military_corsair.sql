CREATE TABLE "catalog_contributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"video_id" text NOT NULL,
	"suggested_title" text,
	"suggested_artist" text,
	"suggested_version" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "karaoke_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"song_id" uuid,
	"video_id" text NOT NULL,
	"label" text NOT NULL,
	"channel" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_failure_rooms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "karaoke_versions_status_ck" CHECK (status IN ('PUBLISHED', 'UNAVAILABLE', 'PENDING'))
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"requester_id" uuid NOT NULL,
	"performer_id" uuid NOT NULL,
	"video_id" text NOT NULL,
	"version_id" uuid,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"title" text,
	"channel" text,
	"thumbnail_url" text NOT NULL,
	"created_seq" bigint NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"manual_rank" integer,
	"pinned_next" boolean DEFAULT false NOT NULL,
	"failure" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "reservations_status_ck" CHECK (status IN ('PENDING', 'CALLED', 'PLAYING', 'COMPLETED', 'SKIPPED', 'FAILED', 'NEEDS_REPLACEMENT', 'CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "song_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"song_id" uuid NOT NULL,
	"alias" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "songs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"artist" text NOT NULL,
	"categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"popular_rank" integer
);
--> statement-breakpoint
CREATE TABLE "video_metadata_cache" (
	"video_id" text PRIMARY KEY NOT NULL,
	"title" text,
	"channel" text,
	"thumbnail_url" text NOT NULL,
	"duration_s" integer,
	"oembed_status" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "video_metadata_status_ck" CHECK (oembed_status IN ('ok', 'invalid', 'gone', 'embed_off'))
);
--> statement-breakpoint
ALTER TABLE "karaoke_versions" ADD CONSTRAINT "karaoke_versions_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_requester_id_participants_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_performer_id_participants_id_fk" FOREIGN KEY ("performer_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_version_id_karaoke_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."karaoke_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "song_aliases" ADD CONSTRAINT "song_aliases_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_contributions_video_uq" ON "catalog_contributions" USING btree ("video_id");--> statement-breakpoint
CREATE UNIQUE INDEX "karaoke_versions_video_uq" ON "karaoke_versions" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "karaoke_versions_song_idx" ON "karaoke_versions" USING btree ("song_id");--> statement-breakpoint
CREATE INDEX "reservations_room_status_idx" ON "reservations" USING btree ("room_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_seq_uq" ON "reservations" USING btree ("room_id","created_seq");--> statement-breakpoint
CREATE INDEX "song_aliases_song_idx" ON "song_aliases" USING btree ("song_id");