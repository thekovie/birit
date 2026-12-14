import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Actor } from "@/lib/permissions";
import { orderQueue } from "@/lib/queue/order";
import type { RoomSnapshot, SnapshotAltVersion, SnapshotReservation, StageSnapshot } from "@/lib/snapshot";
import type { Db } from "@/server/db/client";
import { thumbnailUrl } from "@/lib/youtube";
import { karaokeVersions, participants, reservations, rooms } from "@/server/db/schema";
import { notFound } from "@/server/errors";
import { readPlayback } from "@/server/playback/snapshot";
import { hub } from "@/server/realtime/hub";
import { hostReason, singerReason, type FailureCode, type PlaybackSnapshot } from "@/lib/playback";

/** For songs needing a new video: the other published versions of the same song, by version id. */
async function loadAlternatives(db: Db, versionIds: string[]): Promise<Map<string, SnapshotAltVersion[]>> {
  const current = alias(karaokeVersions, "current");
  const rows = await db
    .select({ forVersion: current.id, id: karaokeVersions.id, videoId: karaokeVersions.videoId, label: karaokeVersions.label, channel: karaokeVersions.channel, isDefault: karaokeVersions.isDefault })
    .from(current)
    .innerJoin(karaokeVersions, and(eq(karaokeVersions.songId, current.songId), ne(karaokeVersions.id, current.id), eq(karaokeVersions.status, "PUBLISHED")))
    .where(inArray(current.id, versionIds));
  const byVersion = new Map<string, SnapshotAltVersion[]>();
  for (const r of rows) byVersion.set(r.forVersion, [...(byVersion.get(r.forVersion) ?? []), { id: r.id, videoId: r.videoId, label: r.label, channel: r.channel, isDefault: r.isDefault, thumbnailUrl: thumbnailUrl(r.videoId) }]);
  return byVersion;
}

async function loadQueue(db: Db, roomId: string, mode: "fair" | "fifo", me: { id: string; isHost: boolean }): Promise<SnapshotReservation[]> {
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
      versionId: reservations.versionId,
      failure: reservations.failure,
    })
    .from(reservations)
    .innerJoin(participants, eq(participants.id, reservations.performerId))
    .where(and(eq(reservations.roomId, roomId), inArray(reservations.status, ["PENDING", "CALLED", "PLAYING", "NEEDS_REPLACEMENT"])));
  const pending = orderQueue(rows, mode);
  const position = new Map(pending.map((r, i) => [r.id, i + 1]));
  const inStatus = (...statuses: string[]) => rows.filter((r) => statuses.includes(r.status)).sort((a, b) => a.createdSeq - b.createdSeq);
  const ordered = [...inStatus("CALLED", "PLAYING"), ...pending, ...inStatus("NEEDS_REPLACEMENT")];
  // Only the host and the performer are told a song needs a new video, and what to replace it with.
  const mayFix = (r: (typeof rows)[number]) => r.status === "NEEDS_REPLACEMENT" && (me.isHost || r.performerId === me.id);
  const versionIds = [...new Set(ordered.filter((r) => mayFix(r) && r.versionId).map((r) => r.versionId!))];
  const alternatives = versionIds.length ? await loadAlternatives(db, versionIds) : new Map<string, SnapshotAltVersion[]>();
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
    isMine: r.performerId === me.id,
    position: position.get(r.id) ?? null,
    pinnedNext: r.pinnedNext,
    manualRank: r.manualRank,
    ...(mayFix(r) ? { altVersions: (r.versionId && alternatives.get(r.versionId)) || [] } : {}),
    ...(mayFix(r) && me.isHost ? { failure: failureOf(r.failure) } : {}),
    ...(mayFix(r) && !me.isHost ? { failureReason: r.failure ? singerReason((r.failure as { code: FailureCode }).code) : null } : {}),
  }));
}

const failureOf = (failure: unknown) => (failure ? { code: (failure as { code: FailureCode }).code, reason: hostReason((failure as { code: FailureCode }).code) } : null);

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
  const isHost = actor.role === "HOST";
  const queue = waiting ? [] : await loadQueue(db, room.id, room.settings.queueMode, { id: actor.participantId, isHost });
  // The queue holds exactly the active songs (waiting, called, playing, needing a new video), so it doubles as the count.
  const activeSongs = (id: string) => queue.filter((r) => r.performerId === id).length;
  const people = rows
    .filter((p) => isHost || p.approval === "APPROVED")
    .map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      approval: p.approval === "PENDING" ? ("PENDING" as const) : ("APPROVED" as const),
      connected: connected.has(p.id),
      hasPhone: p.hasPhone,
      ...(isHost ? { activeSongs: activeSongs(p.id) } : {}),
    }));
  const played = await readPlayback(db, room.id);
  return {
    room: { id: room.id, name: room.name, code: room.code, status: room.status, revision: room.revision, settings: room.settings },
    me: { participantId: actor.participantId, role: actor.role, name: actor.displayName, approval: waiting ? "PENDING" : "APPROVED" },
    participants: people,
    presence: people.filter((p) => p.approval === "APPROVED" && p.connected).length,
    queue,
    mine: queue.filter((r) => r.isMine),
    serverNow: Date.now(),
    playback: waiting ? null : isHost ? played.playback : guestPlayback(played.playback),
    ...(isHost ? { stageState: played.stageState } : {}),
  };
}

/** Guests see the player's state and buffering, not the host's command or volume. */
function guestPlayback(pb: PlaybackSnapshot): PlaybackSnapshot {
  const copy = { ...pb };
  delete copy.commandKind;
  delete copy.volume;
  delete copy.muted;
  return copy;
}

/** What the stage screen may see (and only what it draws): the party, the player's state, who is singing and who is next. */
export async function getStageSnapshot(db: Db, actor: Actor): Promise<StageSnapshot> {
  const [room] = await db.select().from(rooms).where(eq(rooms.id, actor.roomId));
  if (!room) throw notFound();
  const { playback } = await readPlayback(db, room.id);
  const rows = await db
    .select({ id: reservations.id, videoId: reservations.videoId, title: reservations.title, status: reservations.status, performerId: reservations.performerId, performerName: participants.displayName, round: reservations.round, manualRank: reservations.manualRank, pinnedNext: reservations.pinnedNext, createdSeq: reservations.createdSeq })
    .from(reservations)
    .innerJoin(participants, eq(participants.id, reservations.performerId))
    .where(and(eq(reservations.roomId, room.id), inArray(reservations.status, ["PENDING", "CALLED", "PLAYING"])));
  const waiting = orderQueue(rows, room.settings.queueMode);
  const current = rows.find((r) => r.id === playback.reservationId);
  const people = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.roomId, room.id), isNull(participants.removedAt), ne(participants.role, "STAGE"), eq(participants.approval, "APPROVED")));
  const here = new Set(hub().connectedIn(room.id));
  return {
    room: { id: room.id, name: room.name, code: room.code, status: room.status, revision: room.revision },
    connected: people.filter((p) => here.has(p.id)).length,
    countdownS: room.settings.countdownS,
    serverNow: Date.now(),
    playback,
    current: current ? { videoId: current.videoId, title: current.title, performerName: current.performerName } : null,
    next: waiting[0] ? { performerName: waiting[0].performerName, title: waiting[0].title } : null,
    queueCount: waiting.length,
  };
}
