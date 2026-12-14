CREATE TABLE "playback" (
	"room_id" uuid PRIMARY KEY NOT NULL,
	"state" text DEFAULT 'IDLE' NOT NULL,
	"reservation_id" uuid,
	"run_no" integer DEFAULT 0 NOT NULL,
	"command_id" uuid,
	"command_kind" text,
	"command_at" timestamp with time zone,
	"acked_command_id" uuid,
	"position_s" real DEFAULT 0 NOT NULL,
	"duration_s" real,
	"position_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"stage_participant_id" uuid,
	"lease_expires_at" timestamp with time zone,
	"stage_state" text,
	"break_pending" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playback_state_ck" CHECK (state IN ('IDLE', 'CALLED', 'LOADING', 'PLAYING', 'PAUSED', 'BREAK')),
	CONSTRAINT "playback_stage_state_ck" CHECK (stage_state IS NULL OR stage_state IN ('ok', 'needs_tap', 'config_error', 'player_error'))
);
--> statement-breakpoint
CREATE TABLE "stage_pairings" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"room_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "playback" ADD CONSTRAINT "playback_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playback" ADD CONSTRAINT "playback_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playback" ADD CONSTRAINT "playback_stage_participant_id_participants_id_fk" FOREIGN KEY ("stage_participant_id") REFERENCES "public"."participants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_pairings" ADD CONSTRAINT "stage_pairings_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stage_pairings_room_uq" ON "stage_pairings" USING btree ("room_id");