import { and, eq, isNull, sql } from "drizzle-orm";
import { randomJoinCode } from "@/server/auth/credentials";
import type { Tx } from "@/server/db/client";
import { invites, rooms } from "@/server/db/schema";
import type { Applied, RoomRow } from "@/server/mutations";
import { insertInvite } from "./create";

/**
 * Host rotates the room code and the invite token (D9): the old link and code stop working for newcomers, while
 * everyone already in keeps their cookie.
 */
export async function regenerateInvite(tx: Tx, room: RoomRow): Promise<Applied<{ code: string }>> {
  let code = randomJoinCode();
  while ((await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.code, code))).length > 0) code = randomJoinCode();
  await tx.update(rooms).set({ code }).where(eq(rooms.id, room.id));
  await tx.update(invites).set({ revokedAt: sql`now()` }).where(and(eq(invites.roomId, room.id), isNull(invites.revokedAt)));
  await insertInvite(tx, room.id);
  return { result: { code }, event: { type: "room.invite_regenerated", payload: {} } };
}
