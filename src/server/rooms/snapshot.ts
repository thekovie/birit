import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Actor } from "@/lib/permissions";
import { orderQueue } from "@/lib/queue/order";
import type { RoomSnapshot, SnapshotReservation } from "@/lib/snapshot";
import type { Db } from "@/server/db/client";
import { participants, reservations, rooms } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { hub } from "@/server/realtime/hub";

async function loadQueue(db: Db, roomId: string, mode: "fair" | "fifo", meId: string): Promise<SnapshotReservation[]> {
  const rows = await db
    .select({
      id: reservations.id,
      videoId: reservations.videoId,
      title: reservations.title,
      channel: reservations.channel,
      thumbnailUrl: reservations.thumbnailUrl,
      status: reservations.status,
      performerId: reservations.performerId,
      performerName: participants.displayName,
      requesterId: reservations.requesterId,
      pinnedNext: reservations.pinnedNext,
      manualRank: reservations.manualRank,
      round: reservations.round,
      createdSeq: reservations.createdSeq,
    })
    .from(reservations)
    .innerJoin(participants, eq(participants.id, reservations.performerId))
    .where(and(eq(reservations.roomId, roomId), inArray(reservations.status, ["PENDING", "CALLED", "PLAYING", "NEEDS_REPLACEMENT"])));
  const pending = orderQueue(rows, mode);
  const position = new Map(pending.map((r, i) => [r.id, i + 1]));
  const inStatus = (...statuses: string[]) => rows.filter((r) => statuses.includes(r.status)).sort((a, b) => a.createdSeq - b.createdSeq);
  const ordered = [...inStatus("CALLED", "PLAYING"), ...pending, ...inStatus("NEEDS_REPLACEMENT")];
  return ordered.map((r) => ({
    id: r.id,
    videoId: r.videoId,
    title: r.title,
    channel: r.channel,
    thumbnailUrl: r.thumbnailUrl,
    status: r.status as SnapshotReservation["status"],
    performerId: r.performerId,
    performerName: r.performerName,
    requesterId: r.requesterId,
    isMine: r.performerId === meId,
    position: position.get(r.id) ?? null,
    pinnedNext: r.pinnedNext,
    manualRank: r.manualRank,
  }));
}

/** What this person may see of the room: the host sees everyone including guests waiting to be let in; a waiting guest sees only the room name. */
export async function getSnapshot(db: Db, actor: Actor): Promise<RoomSnapshot> {
  const [room] = await db.select().from(rooms).where(eq(rooms.id, actor.roomId));
  const [me] = await db.select({ approval: participants.approval }).from(participants).where(eq(participants.id, actor.participantId));
  if (!room || !me) throw notFound();
  const waiting = me.approval !== "APPROVED";
  const rows = waiting
    ? []
    : await db
        .select({ id: participants.id, name: participants.displayName, role: participants.role, approval: participants.approval, hasPhone: participants.hasPhone })
        .from(participants)
        .where(and(eq(participants.roomId, room.id), isNull(participants.removedAt), ne(participants.role, "STAGE")))
        .orderBy(asc(participants.joinedAt));
  const connected = new Set(hub().connectedIn(room.id));
  const people = rows
    .filter((p) => actor.role === "HOST" || p.approval === "APPROVED")
    .map((p) => ({ id: p.id, name: p.name, role: p.role, approval: p.approval === "PENDING" ? ("PENDING" as const) : ("APPROVED" as const), connected: connected.has(p.id), hasPhone: p.hasPhone }));
  const queue = waiting ? [] : await loadQueue(db, room.id, room.settings.queueMode, actor.participantId);
  return {
    room: { id: room.id, name: room.name, code: room.code, status: room.status, revision: room.revision, settings: room.settings },
    me: { participantId: actor.participantId, role: actor.role, name: actor.displayName, approval: waiting ? "PENDING" : "APPROVED" },
    participants: people,
    presence: people.filter((p) => p.approval === "APPROVED" && p.connected).length,
    queue,
    mine: queue.filter((r) => r.isMine),
  };
}
