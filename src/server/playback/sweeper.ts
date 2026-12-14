import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import { log } from "@/lib/logger";
import type { Db } from "@/server/db/client";
import { playback, rooms } from "@/server/db/schema";
import { commitEvent } from "@/server/mutations";

export const SWEEP_INTERVAL_MS = 10_000;

/**
 * Flags stages whose lease ran out: clears the lease (the stage id stays, so the host sees "disconnected" rather than
 * "none") and announces it once (silently for a closed or expired room). Playback state is kept; the stage resumes the song when it comes back.
 */
export async function sweepStageLeases(db: Db): Promise<number> {
  const lapsed = await db.select({ roomId: playback.roomId }).from(playback).where(and(isNotNull(playback.leaseExpiresAt), lt(playback.leaseExpiresAt, sql`now()`)));
  let flagged = 0;
  for (const { roomId } of lapsed) {
    await db.transaction(async (tx) => {
      const [room] = await tx.select().from(rooms).where(eq(rooms.id, roomId)).for("update");
      if (!room) return;
      // Judged again under the lock: a heartbeat may have renewed it meanwhile.
      const cleared = await tx
        .update(playback)
        .set({ leaseExpiresAt: null, updatedAt: sql`now()` })
        .where(and(eq(playback.roomId, roomId), isNotNull(playback.leaseExpiresAt), lt(playback.leaseExpiresAt, sql`now()`)))
        .returning({ roomId: playback.roomId });
      if (cleared.length === 0) return;
      // A closed or expired room is not revived: commitEvent would slide expiresAt another idle period.
      if (room.status === "CLOSED" || room.expiresAt.getTime() <= Date.now()) return;
      await commitEvent(tx, room, { type: "stage.disconnected", payload: {} });
      flagged += 1;
    });
  }
  return flagged;
}

export async function sweepSafely(db: Db): Promise<void> {
  try {
    await sweepStageLeases(db);
  } catch (error) {
    log.warn("stage sweep failed", { error });
  }
}
