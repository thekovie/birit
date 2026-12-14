import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Actor } from "@/lib/permissions";
import { orderQueue, type QueueMode } from "@/lib/queue/order";
import { requireHost } from "@/server/auth/actor";
import type { Tx } from "@/server/db/client";
import { participants, reservations, rooms } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { settle } from "@/server/playback/coordinator";
import type { Applied, RoomRow } from "@/server/mutations";
import { loadQueueRows } from "./queue-rows";
import { closeRoundGap } from "./reserve";

async function pendingRow(tx: Tx, room: RoomRow, reservationId: string) {
  const rows = await loadQueueRows(tx, room.id);
  const row = rows.find((r) => r.id === reservationId);
  if (!row) throw new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
  if (row.status !== "PENDING") throw new AppError(409, "NOT_PENDING", "That song isn’t waiting in the queue.");
  return { rows, row };
}

/**
 * Move one step. The first move freezes the current order as manual ranks 1..n so the swap is exact; songs added later
 * have no rank and sort after. The pinned song is fixed at the front: nothing swaps with it.
 */
export async function hostMove(tx: Tx, room: RoomRow, actor: Actor, reservationId: string, direction: "up" | "down"): Promise<Applied<{ moved: boolean }>> {
  requireHost(actor);
  const { rows, row } = await pendingRow(tx, room, reservationId);
  const ordered = orderQueue(rows, room.settings.queueMode);
  const from = ordered.findIndex((r) => r.id === row.id);
  const to = direction === "up" ? from - 1 : from + 1;
  const neighbour = ordered[to];
  if (!neighbour || row.pinnedNext || neighbour.pinnedNext) return { result: { moved: false }, event: null };
  const ranks = ordered.map((_, i) => i + 1);
  [ranks[from], ranks[to]] = [ranks[to], ranks[from]];
  for (const [i, r] of ordered.entries()) {
    if (r.manualRank !== ranks[i]) await tx.update(reservations).set({ manualRank: ranks[i] }).where(eq(reservations.id, r.id));
  }
  return settle(tx, room.id, { result: { moved: true }, event: { type: "queue.moved", payload: { reservationId, direction } } });
}

/** At most one song is pinned per room: pinning one releases the other. */
export async function hostPlayNext(tx: Tx, room: RoomRow, actor: Actor, reservationId: string): Promise<Applied<{ pinned: boolean }>> {
  requireHost(actor);
  const { row } = await pendingRow(tx, room, reservationId);
  if (row.pinnedNext) return { result: { pinned: true }, event: null };
  await tx.update(reservations).set({ pinnedNext: false }).where(and(eq(reservations.roomId, room.id), eq(reservations.pinnedNext, true)));
  await tx.update(reservations).set({ pinnedNext: true }).where(eq(reservations.id, reservationId));
  return settle(tx, room.id, { result: { pinned: true }, event: { type: "queue.play_next", payload: { reservationId } } });
}

/** Push all of a singer's waiting songs one round later. Only fair rotation has rounds. */
export async function hostDefer(tx: Tx, room: RoomRow, actor: Actor, performerId: string): Promise<Applied<{ deferred: number }>> {
  requireHost(actor);
  if (room.settings.queueMode !== "fair") throw new AppError(409, "DEFER_NEEDS_FAIR", "Deferring only works in fair rotation. Move the song down instead.");
  const [person] = await tx.select({ id: participants.id }).from(participants).where(and(eq(participants.id, performerId), eq(participants.roomId, room.id)));
  if (!person) throw new AppError(404, "PERSON_NOT_FOUND", "That person isn’t in this party.");
  const moved = await tx
    .update(reservations)
    .set({ round: sql`${reservations.round} + 1` })
    .where(and(eq(reservations.roomId, room.id), eq(reservations.performerId, performerId), eq(reservations.status, "PENDING")))
    .returning({ id: reservations.id });
  if (moved.length === 0) return { result: { deferred: 0 }, event: null };
  return settle(tx, room.id, { result: { deferred: moved.length }, event: { type: "queue.deferred", payload: { performerId } } });
}

const clearRanks = (tx: Tx, roomId: string) =>
  tx.update(reservations).set({ manualRank: null }).where(and(eq(reservations.roomId, roomId), isNotNull(reservations.manualRank))).returning({ id: reservations.id });

export async function hostResetRotation(tx: Tx, room: RoomRow, actor: Actor): Promise<Applied<{ reset: boolean }>> {
  requireHost(actor);
  const cleared = await clearRanks(tx, room.id);
  return settle(tx, room.id, { result: { reset: cleared.length > 0 }, event: cleared.length ? { type: "queue.reset", payload: {} } : null });
}

/** Switching mode clears manual ranks; stored rounds stay, so switching back loses nothing. */
export async function setQueueMode(tx: Tx, room: RoomRow, actor: Actor, mode: QueueMode): Promise<Applied<{ queueMode: QueueMode }>> {
  requireHost(actor);
  const cleared = await clearRanks(tx, room.id);
  if (mode === room.settings.queueMode && cleared.length === 0) return { result: { queueMode: mode }, event: null };
  await tx.update(rooms).set({ settings: { ...room.settings, queueMode: mode } }).where(eq(rooms.id, room.id));
  return settle(tx, room.id, { result: { queueMode: mode }, event: { type: "queue.mode", payload: { queueMode: mode } } });
}

/** The host's retry for a song that couldn't play: back in the queue at its kept round, not pinned. */
export async function hostRetry(tx: Tx, room: RoomRow, actor: Actor, reservationId: string): Promise<Applied<{ id: string }>> {
  requireHost(actor);
  await needsAttention(tx, room, reservationId);
  await tx.update(reservations).set({ status: "PENDING", failure: null }).where(eq(reservations.id, reservationId));
  return settle(tx, room.id, { result: { id: reservationId }, event: { type: "reservation.retried", payload: { reservationId } } });
}

/** The host gives up on a song that couldn't play. Like a cancel, the performer's later songs close the gap. */
export async function hostDrop(tx: Tx, room: RoomRow, actor: Actor, reservationId: string): Promise<Applied<{ id: string }>> {
  requireHost(actor);
  const row = await needsAttention(tx, room, reservationId);
  await tx.update(reservations).set({ status: "FAILED", pinnedNext: false, finishedAt: sql`now()` }).where(eq(reservations.id, reservationId));
  await closeRoundGap(tx, row);
  return settle(tx, room.id, { result: { id: reservationId }, event: { type: "reservation.dropped", payload: { reservationId } } });
}

async function needsAttention(tx: Tx, room: RoomRow, reservationId: string) {
  const [row] = await tx.select().from(reservations).where(and(eq(reservations.id, reservationId), eq(reservations.roomId, room.id)));
  if (!row) throw new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
  if (row.status !== "NEEDS_REPLACEMENT") throw new AppError(409, "NOT_FAILED", "That song isn’t waiting for a new video.");
  return row;
}

/** Cancels every waiting song and every song waiting for a new video; the one being sung keeps going. */
export async function hostClearQueue(tx: Tx, room: RoomRow, actor: Actor): Promise<Applied<{ cleared: number }>> {
  requireHost(actor);
  const cleared = await tx
    .update(reservations)
    .set({ status: "CANCELLED", pinnedNext: false, finishedAt: sql`now()` })
    .where(and(eq(reservations.roomId, room.id), inArray(reservations.status, ["PENDING", "NEEDS_REPLACEMENT"])))
    .returning({ id: reservations.id });
  if (cleared.length === 0) return { result: { cleared: 0 }, event: null };
  return settle(tx, room.id, { result: { cleared: cleared.length }, event: { type: "queue.cleared", payload: { count: cleared.length } } });
}
