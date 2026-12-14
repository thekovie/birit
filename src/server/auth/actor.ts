import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Db } from "@/server/db/client";
import { credentials, participants, roomEvents, rooms } from "@/server/db/schema";
import { forbidden } from "@/server/errors";
import { canUseQueue, type Actor } from "@/lib/permissions";
import { hashToken } from "./credentials";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

type Identity = Actor & { removedAt: Date | null };

/** The participant behind a room cookie, removed or not. Null when the token is missing, unknown, revoked or for another room. */
async function lookup(db: Db, roomId: string, token: string | undefined): Promise<Identity | null> {
  if (!token || !isUuid(roomId) || token.length > 128) return null;
  const [row] = await db
    .select({ participantId: participants.id, role: participants.role, displayName: participants.displayName, roomId: participants.roomId, removedAt: participants.removedAt })
    .from(credentials)
    .innerJoin(participants, eq(participants.id, credentials.participantId))
    // A room past its expiry is gone, even before cleanup removes it.
    .innerJoin(rooms, and(eq(rooms.id, credentials.roomId), gt(rooms.expiresAt, sql`now()`)))
    .where(
      and(
        eq(credentials.hash, hashToken(token)),
        eq(credentials.roomId, roomId),
        isNull(credentials.revokedAt),
        or(isNull(credentials.expiresAt), gt(credentials.expiresAt, sql`now()`)),
      ),
    );
  return row ?? null;
}

/**
 * Who is asking, from their room cookie. A removed guest is nobody here (see `removalReason` to tell them why).
 * The phone cookie never resolves a stage credential and the stage cookie only does, so the two can't be swapped.
 */
export async function resolveActor(db: Db, roomId: string, token: string | undefined, cookie: "phone" | "stage" = "phone"): Promise<Actor | null> {
  const row = await lookup(db, roomId, token);
  if (!row || row.removedAt || (row.role === "STAGE") !== (cookie === "stage")) return null;
  return { participantId: row.participantId, roomId: row.roomId, role: row.role, displayName: row.displayName };
}

/** Why a removed person is out: the host removed or rejected them, or (a stage) it was replaced or disconnected. */
export type RemovalReason = "removed" | "rejected" | "replaced" | "disconnected";

/**
 * Null unless the host removed this person. Their credential is revoked at removal, so this reads the participant row,
 * and the reason recorded on its removal event.
 */
export async function removalReason(db: Db, roomId: string, token: string | undefined): Promise<RemovalReason | null> {
  if (!token || !isUuid(roomId) || token.length > 128) return null;
  const [row] = await db
    .select({
      removedAt: participants.removedAt,
      reason: sql<string | null>`(SELECT ${roomEvents.payload}->>'reason' FROM ${roomEvents} WHERE ${roomEvents.roomId} = ${participants.roomId} AND ${roomEvents.eventType} = 'participant.removed' AND ${roomEvents.payload}->>'participantId' = ${participants.id}::text ORDER BY ${roomEvents.revision} DESC LIMIT 1)`,
    })
    .from(credentials)
    .innerJoin(participants, eq(participants.id, credentials.participantId))
    .where(and(eq(credentials.hash, hashToken(token)), eq(credentials.roomId, roomId)));
  if (!row?.removedAt) return null;
  return row.reason === "rejected" || row.reason === "replaced" || row.reason === "disconnected" ? row.reason : "removed";
}

export function requireHost(actor: Pick<Actor, "role">): void {
  if (actor.role !== "HOST") throw forbidden();
}

/** Songbook, queue and reservations are for approved, non-stage people: a waiting guest gets nothing, not even oEmbed lookups. */
export async function requireApproved(db: Pick<Db, "select">, actor: Actor): Promise<void> {
  const [me] = await db.select({ approval: participants.approval }).from(participants).where(eq(participants.id, actor.participantId));
  if (!me || !canUseQueue(actor, me.approval)) throw forbidden("You can use the queue once the host lets you in.");
}
