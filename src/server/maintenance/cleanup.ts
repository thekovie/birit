import { sql } from "drizzle-orm";
import { getEnv } from "@/env";
import type { Db } from "@/server/db/client";
import { rooms } from "@/server/db/schema";

/** How often the in-process cleanup runs. Deletion is at most this late. */
export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * A room expires after ROOM_IDLE_HOURS without activity (it stops answering at once); its rows are deleted
 * DELETE_AFTER_DAYS later. Deleting the room removes everything that belongs to it (all foreign keys cascade).
 */
export async function deleteExpiredRooms(db: Db, now: Date = new Date()): Promise<number> {
  const days = getEnv().DELETE_AFTER_DAYS;
  const deleted = await db
    .delete(rooms)
    .where(sql`${rooms.expiresAt} <= ${now.toISOString()}::timestamptz - make_interval(days => ${days})`)
    .returning({ id: rooms.id });
  return deleted.length;
}
