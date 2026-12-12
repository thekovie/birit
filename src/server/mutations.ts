import { and, eq, sql } from "drizzle-orm";
import { getEnv } from "@/env";
import type { Db, Tx } from "@/server/db/client";
import { mutationRecords, participants, roomEvents, rooms } from "@/server/db/schema";
import { AppError, closed, notFound } from "@/server/errors";
import { limitMutations } from "@/server/limits";
import type { Actor } from "@/lib/permissions";

export type RoomRow = typeof rooms.$inferSelect;

export interface MutationEvent {
  type: string;
  payload: Record<string, unknown>;
}

export interface Applied<T> {
  result: T;
  /** `null`: nothing changed, so no event and no revision bump (the key is still recorded). */
  event: MutationEvent | null;
}

export interface MutationOutcome<T> {
  result: T;
  /** The room revision this mutation produced (or produced the first time, for a replay). */
  revision: number;
  replayed: boolean;
}

interface Options {
  idempotencyKey: string;
  type: string;
}

export const EVENTS_CHANNEL = "birit_events";

/**
 * Appends one event to a room, under the room's row lock: bumps the revision (gap-free), slides the idle expiry,
 * stores the durable event and rings the NOTIFY bell. NOTIFY is delivered only if the transaction commits.
 */
export async function commitEvent(tx: Tx, room: Pick<RoomRow, "id" | "revision">, event: MutationEvent): Promise<number> {
  const revision = room.revision + 1;
  await tx
    .update(rooms)
    .set({ revision, lastActivityAt: sql`now()`, expiresAt: sql`now() + make_interval(hours => ${getEnv().ROOM_IDLE_HOURS})` })
    .where(eq(rooms.id, room.id));
  await tx.insert(roomEvents).values({ roomId: room.id, revision, eventType: event.type, payload: event.payload });
  await tx.execute(sql`SELECT pg_notify(${EVENTS_CHANNEL}, ${`${room.id}:${revision}`})`);
  return revision;
}

/**
 * The one way room state changes: in a single transaction, lock the room row (mutations on one room run one at a
 * time), replay a retried idempotency key instead of applying it twice, apply the change, and commit its event.
 */
export async function runMutation<T>(db: Db, actor: Actor, options: Options, apply: (tx: Tx, room: RoomRow, actor: Actor) => Promise<Applied<T>>): Promise<MutationOutcome<T>> {
  limitMutations(actor);
  return db.transaction(async (tx) => {
    const [room] = await tx.select().from(rooms).where(eq(rooms.id, actor.roomId)).for("update");
    if (!room) throw notFound();
    // Checked again under the lock: a change sent just before the host removed this guest waits behind the removal
    // and must not land after it.
    const [me] = await tx.select({ removedAt: participants.removedAt, role: participants.role }).from(participants).where(eq(participants.id, actor.participantId));
    if (!me) throw notFound();
    if (me.removedAt) throw new AppError(403, "REMOVED", "The host removed you from this party.");
    if (me.role !== actor.role) throw new AppError(403, "ROLE_CHANGED", "Your role changed. Reload to continue.");

    const [previous] = await tx
      .select({ result: mutationRecords.result, mutationType: mutationRecords.mutationType })
      .from(mutationRecords)
      .where(and(eq(mutationRecords.roomId, room.id), eq(mutationRecords.actorId, actor.participantId), eq(mutationRecords.idempotencyKey, options.idempotencyKey)));
    if (previous) {
      // A key belongs to one change (its kind and its target); reusing it for another change is a client bug, not a retry.
      if (previous.mutationType !== options.type) throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "This request key was already used for a different change.");
      const stored = previous.result as { result: T; revision: number };
      return { result: stored.result, revision: stored.revision, replayed: true };
    }

    if (room.status === "CLOSED") throw closed();
    // Past its expiry: gone (and never revived by a late change), even before cleanup runs.
    if (room.expiresAt.getTime() <= Date.now()) throw notFound();

    const { result, event } = await apply(tx, room, actor);
    const revision = event ? await commitEvent(tx, room, event) : room.revision;
    await tx.insert(mutationRecords).values({ roomId: room.id, actorId: actor.participantId, idempotencyKey: options.idempotencyKey, mutationType: options.type, result: { result, revision } });
    return { result, revision, replayed: false };
  });
}
