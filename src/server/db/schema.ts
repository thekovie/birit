import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { DEFAULT_SETTINGS, type RoomSettings } from "../../lib/settings";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const id = () => uuid("id").primaryKey().defaultRandom();
const roomRef = () =>
  uuid("room_id")
    .notNull()
    .references(() => rooms.id, { onDelete: "cascade" });
const participantRef = (name = "participant_id") =>
  uuid(name)
    .notNull()
    .references(() => participants.id, { onDelete: "cascade" });

export const ROOM_STATUSES = ["OPEN", "LOCKED", "CLOSED"] as const;
export const ROLES = ["HOST", "GUEST", "STAGE"] as const;
export const APPROVALS = ["PENDING", "APPROVED", "REJECTED"] as const;

const inList = (column: string, values: readonly string[]) => sql.raw(`${column} IN (${values.map((v) => `'${v}'`).join(", ")})`);

/** One karaoke party. `revision` goes up by one with every committed change; `seq` orders reservations later. */
export const rooms = pgTable(
  "rooms",
  {
    id: id(),
    /** Short code people can type instead of scanning (Crockford base32). Rotated when the host regenerates the invite. */
    code: text("code").notNull(),
    name: text("name").notNull(),
    status: text("status", { enum: ROOM_STATUSES }).notNull().default("OPEN"),
    settings: jsonb("settings").$type<RoomSettings>().notNull().default(DEFAULT_SETTINGS),
    revision: bigint("revision", { mode: "number" }).notNull().default(0),
    seq: bigint("seq", { mode: "number" }).notNull().default(0),
    createdAt: createdAt(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("rooms_code_uq").on(t.code),
    index("rooms_expires_at_idx").on(t.expiresAt),
    check("rooms_status_ck", inList("status", ROOM_STATUSES)),
    check("rooms_revision_ck", sql`revision >= 0`),
  ],
);

export const participants = pgTable(
  "participants",
  {
    id: id(),
    roomId: roomRef(),
    displayName: text("display_name").notNull(),
    role: text("role", { enum: ROLES }).notNull(),
    /** False for a singer the host added who has no phone. */
    hasPhone: boolean("has_phone").notNull().default(true),
    approval: text("approval", { enum: APPROVALS }).notNull().default("APPROVED"),
    joinedAt: createdAt(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    // Soft delete: the row must stay so names on past songs still resolve.
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    index("participants_room_idx").on(t.roomId),
    check("participants_role_ck", inList("role", ROLES)),
    check("participants_approval_ck", inList("approval", APPROVALS)),
    // Exactly one host per room.
    uniqueIndex("participants_one_host_uq").on(t.roomId).where(sql`role = 'HOST'`),
  ],
);

/** Only the SHA-256 of a credential is stored; the raw token lives in the participant's HttpOnly cookie. */
export const credentials = pgTable(
  "credentials",
  {
    hash: text("hash").primaryKey(),
    roomId: roomRef(),
    participantId: participantRef(),
    type: text("type", { enum: ROLES }).notNull(),
    createdAt: createdAt(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [index("credentials_participant_idx").on(t.participantId), check("credentials_type_ck", inList("type", ROLES))],
);

/** Hashed and separate from session credentials: redeeming one issues a new session credential and a new code. */
export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    hash: text("hash").primaryKey(),
    roomId: roomRef(),
    participantId: participantRef(),
    createdAt: createdAt(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [index("recovery_codes_participant_idx").on(t.participantId)],
);

/** The invite token; rotated together with the room code when the host regenerates the invite. */
export const invites = pgTable(
  "invites",
  {
    tokenHash: text("token_hash").primaryKey(),
    roomId: roomRef(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("invites_room_idx").on(t.roomId)],
);

/** Idempotency: a retried mutation with the same key returns the stored result instead of applying twice. */
export const mutationRecords = pgTable(
  "mutation_records",
  {
    id: id(),
    roomId: roomRef(),
    actorId: participantRef("actor_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    mutationType: text("mutation_type").notNull(),
    result: jsonb("result").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("mutations_key_uq").on(t.roomId, t.actorId, t.idempotencyKey)],
);

/** Durable, replayable event log; SSE reads from here, NOTIFY only rings the bell. */
export const roomEvents = pgTable(
  "room_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    roomId: roomRef(),
    revision: bigint("revision", { mode: "number" }).notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("events_revision_uq").on(t.roomId, t.revision)],
);

export const RESERVATION_STATUSES = ["PENDING", "CALLED", "PLAYING", "COMPLETED", "SKIPPED", "FAILED", "NEEDS_REPLACEMENT", "CANCELLED"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
export const VERSION_STATUSES = ["PUBLISHED", "UNAVAILABLE", "PENDING"] as const;
export const VERSION_SOURCES = ["seed", "community"] as const;
export const OEMBED_STATUSES = ["ok", "invalid", "gone", "embed_off"] as const;

/**
 * One song someone wants to sing. Title, channel and thumbnail are copied at reserve time so the queue renders without
 * the metadata cache. `round`, `manual_rank` and `pinned_next` are the stored keys the queue order is computed from.
 */
export const reservations = pgTable(
  "reservations",
  {
    id: id(),
    roomId: roomRef(),
    requesterId: participantRef("requester_id"),
    performerId: participantRef("performer_id"),
    videoId: text("video_id").notNull(),
    versionId: uuid("version_id").references(() => karaokeVersions.id, { onDelete: "set null" }),
    status: text("status", { enum: RESERVATION_STATUSES }).notNull().default("PENDING"),
    title: text("title"),
    channel: text("channel"),
    thumbnailUrl: text("thumbnail_url").notNull(),
    createdSeq: bigint("created_seq", { mode: "number" }).notNull(),
    round: integer("round").notNull().default(0),
    manualRank: integer("manual_rank"),
    pinnedNext: boolean("pinned_next").notNull().default(false),
    failure: jsonb("failure"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("reservations_room_status_idx").on(t.roomId, t.status),
    uniqueIndex("reservations_seq_uq").on(t.roomId, t.createdSeq),
    check("reservations_status_ck", inList("status", RESERVATION_STATUSES)),
  ],
);

export const songs = pgTable("songs", {
  id: id(),
  title: text("title").notNull(),
  artist: text("artist").notNull(),
  categories: text("categories").array().notNull().default(sql`'{}'::text[]`),
  popularRank: integer("popular_rank"),
});

export const songAliases = pgTable(
  "song_aliases",
  {
    id: id(),
    songId: uuid("song_id")
      .notNull()
      .references(() => songs.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
  },
  (t) => [index("song_aliases_song_idx").on(t.songId)],
);

/** One YouTube video that can be sung; a song may have several. */
export const karaokeVersions = pgTable(
  "karaoke_versions",
  {
    id: id(),
    songId: uuid("song_id").references(() => songs.id, { onDelete: "cascade" }),
    videoId: text("video_id").notNull(),
    label: text("label").notNull(),
    channel: text("channel"),
    isDefault: boolean("is_default").notNull().default(false),
    status: text("status", { enum: VERSION_STATUSES }).notNull().default("PENDING"),
    source: text("source", { enum: VERSION_SOURCES }).notNull().default("seed"),
    failureCount: integer("failure_count").notNull().default(0),
    lastFailureRooms: jsonb("last_failure_rooms").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    uniqueIndex("karaoke_versions_video_uq").on(t.videoId),
    index("karaoke_versions_song_idx").on(t.songId),
    check("karaoke_versions_status_ck", inList("status", VERSION_STATUSES)),
  ],
);

/** What YouTube told us about a video; kept apart from the catalog and refetched when older than 30 days. */
export const videoMetadataCache = pgTable(
  "video_metadata_cache",
  {
    videoId: text("video_id").primaryKey(),
    title: text("title"),
    channel: text("channel"),
    thumbnailUrl: text("thumbnail_url").notNull(),
    durationS: integer("duration_s"),
    oembedStatus: text("oembed_status", { enum: OEMBED_STATUSES }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [check("video_metadata_status_ck", inList("oembed_status", OEMBED_STATUSES))],
);

/** A guest's optional hint for the catalog. Deliberately no room and no name. */
export const catalogContributions = pgTable(
  "catalog_contributions",
  {
    id: id(),
    videoId: text("video_id").notNull(),
    suggestedTitle: text("suggested_title"),
    suggestedArtist: text("suggested_artist"),
    suggestedVersion: text("suggested_version"),
    status: text("status").notNull().default("PENDING"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("catalog_contributions_video_uq").on(t.videoId)],
);
