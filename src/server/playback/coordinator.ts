import { and, eq, sql, type SQL } from "drizzle-orm";
import { orderQueue } from "@/lib/queue/order";
import { availabilityOf, hostReason, type FailureCode, type PlaybackState } from "@/lib/playback";
import { log } from "@/lib/logger";
import type { Tx } from "@/server/db/client";
import { karaokeVersions, playback, reservations, rooms } from "@/server/db/schema";
import type { Applied } from "@/server/mutations";
import { loadQueueRows } from "@/server/reservations/queue-rows";

/** A stage that has not been heard from for this long is "disconnected" (heartbeats come every 15 s). */
export const LEASE_S = 45;

export type PlaybackRow = typeof playback.$inferSelect & { leaseLive: boolean };

const ACTIVE: readonly PlaybackState[] = ["CALLED", "LOADING", "PLAYING", "PAUSED"];
export const isActive = (state: PlaybackState) => ACTIVE.includes(state);

/** The room's playback row, created idle on first use. The caller holds the room lock. */
export async function getPlayback(tx: Tx, roomId: string): Promise<PlaybackRow> {
  await tx.insert(playback).values({ roomId }).onConflictDoNothing();
  const [row] = await tx
    .select({ row: playback, leaseLive: sql<boolean>`COALESCE(${playback.leaseExpiresAt} > now(), false)` })
    .from(playback)
    .where(eq(playback.roomId, roomId));
  return { ...row.row, leaseLive: row.leaseLive };
}

/** Columns to change; a value may be a SQL expression (the lease is judged by the database's clock, not the app's). */
export type PlaybackPatch = { [K in keyof typeof playback.$inferInsert]?: (typeof playback.$inferInsert)[K] | SQL };

export async function patchPlayback(tx: Tx, roomId: string, patch: PlaybackPatch): Promise<void> {
  await tx.update(playback).set({ ...patch, updatedAt: sql`now()` }).where(eq(playback.roomId, roomId));
}

/** A fresh run: the player must start over, so reports from the previous run are stale. */
const newRun = (pb: PlaybackRow, state: PlaybackState, extra: PlaybackPatch = {}) => ({ state, runNo: pb.runNo + 1, retries: 0, positionS: 0, positionAt: new Date(), buffering: false, ...extra });

/**
 * Brings playback in line with the queue; safe to call after any change, it acts only when something is due:
 * idle with a live stage and a waiting song -> call it (its pin is cleared); a song in progress -> make sure the
 * next singer is pinned, so a later arrival or reorder can't change who was announced. Returns whether anything changed.
 */
export async function callNextIfReady(tx: Tx, roomId: string): Promise<boolean> {
  let pb = await getPlayback(tx, roomId);
  const [room] = await tx.select({ settings: rooms.settings }).from(rooms).where(eq(rooms.id, roomId));
  const rows = await loadQueueRows(tx, roomId);
  let changed = false;

  if (pb.state === "IDLE" && pb.leaseLive) {
    const head = orderQueue(rows, room.settings.queueMode)[0];
    if (head) {
      await tx.update(reservations).set({ status: "CALLED", pinnedNext: false }).where(eq(reservations.id, head.id));
      await patchPlayback(tx, roomId, newRun(pb, "CALLED", { reservationId: head.id, durationS: null }));
      head.status = "CALLED";
      head.pinnedNext = false;
      pb = { ...pb, state: "CALLED" };
      changed = true;
    }
  }

  if (isActive(pb.state) && !rows.some((r) => r.status === "PENDING" && r.pinnedNext)) {
    const next = orderQueue(rows, room.settings.queueMode)[0];
    if (next) {
      await tx.update(reservations).set({ pinnedNext: true }).where(eq(reservations.id, next.id));
      changed = true;
    }
  }
  return changed;
}

/** `callNextIfReady` after a queue change; a change that would otherwise be silent still tells everyone. */
export async function settle<T>(tx: Tx, roomId: string, applied: Applied<T>): Promise<Applied<T>> {
  const changed = await callNextIfReady(tx, roomId);
  return changed && !applied.event ? { ...applied, event: { type: "playback.advanced", payload: {} } } : applied;
}

/** The current run is over (sung, skipped or failed): idle, or on break if one was asked for, then call the next song. */
export async function endRun(tx: Tx, roomId: string, pb: PlaybackRow, patch: PlaybackPatch = {}): Promise<void> {
  await patchPlayback(tx, roomId, { state: pb.breakPending ? "BREAK" : "IDLE", breakPending: false, reservationId: null, buffering: false, ...patch });
  await callNextIfReady(tx, roomId);
}

/** A video YouTube refused in two different rooms is flagged unavailable; the same room failing twice counts once. */
export async function countCatalogFailure(tx: Tx, versionId: string, roomId: string): Promise<void> {
  await tx
    .update(karaokeVersions)
    .set({
      failureCount: sql`${karaokeVersions.failureCount} + 1`,
      lastFailureRooms: sql`${karaokeVersions.lastFailureRooms} || to_jsonb(${roomId}::text)`,
      status: sql`CASE WHEN ${karaokeVersions.status} = 'PUBLISHED' AND jsonb_array_length(${karaokeVersions.lastFailureRooms}) + 1 >= 2 THEN 'UNAVAILABLE' ELSE ${karaokeVersions.status} END`,
    })
    .where(and(eq(karaokeVersions.id, versionId), sql`NOT (${karaokeVersions.lastFailureRooms} @> to_jsonb(${roomId}::text))`));
}

/** The song can't be sung as it is: it waits for a new video and keeps its place; the next song is called. */
export async function failRun(tx: Tx, roomId: string, pb: PlaybackRow, code: FailureCode, countsAgainstVideo: boolean, patch: PlaybackPatch = {}): Promise<void> {
  const [row] = await tx.update(reservations).set({ status: "NEEDS_REPLACEMENT", pinnedNext: false, failure: { code, availability: availabilityOf(code), reason: hostReason(code) } }).where(eq(reservations.id, pb.reservationId!)).returning({ versionId: reservations.versionId, videoId: reservations.videoId });
  log.warn("playback.failed", { roomId, reservationId: pb.reservationId, videoId: row?.videoId, code, availability: availabilityOf(code), runNo: pb.runNo });
  if (countsAgainstVideo && row?.versionId) await countCatalogFailure(tx, row.versionId, roomId);
  await endRun(tx, roomId, pb, patch);
}
