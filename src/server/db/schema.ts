import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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
