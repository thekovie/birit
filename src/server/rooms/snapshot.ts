import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { Actor } from "@/lib/permissions";
import type { RoomSnapshot } from "@/lib/snapshot";
import type { Db } from "@/server/db/client";
import { participants, rooms } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { hub } from "@/server/realtime/hub";

/** What this person may see of the room: the host sees everyone including guests waiting to be let in; a waiting guest sees only the room name. */
export async function getSnapshot(db: Db, actor: Actor): Promise<RoomSnapshot> {
  const [room] = await db.select().from(rooms).where(eq(rooms.id, actor.roomId));
  const [me] = await db.select({ approval: participants.approval }).from(participants).where(eq(participants.id, actor.participantId));
  if (!room || !me) throw notFound();
  const waiting = me.approval !== "APPROVED";
  const rows = waiting
    ? []
    : await db
        .select({ id: participants.id, name: participants.displayName, role: participants.role, approval: participants.approval })
        .from(participants)
        .where(and(eq(participants.roomId, room.id), isNull(participants.removedAt), ne(participants.role, "STAGE")))
        .orderBy(asc(participants.joinedAt));
  const connected = new Set(hub().connectedIn(room.id));
  const people = rows
    .filter((p) => actor.role === "HOST" || p.approval === "APPROVED")
    .map((p) => ({ id: p.id, name: p.name, role: p.role, approval: p.approval === "PENDING" ? ("PENDING" as const) : ("APPROVED" as const), connected: connected.has(p.id) }));
  return {
    room: { id: room.id, name: room.name, code: room.code, status: room.status, revision: room.revision, settings: room.settings },
    me: { participantId: actor.participantId, role: actor.role, name: actor.displayName, approval: waiting ? "PENDING" : "APPROVED" },
    participants: people,
    presence: people.filter((p) => p.approval === "APPROVED" && p.connected).length,
  };
}
