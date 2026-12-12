import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { canModifyReservation, canReserveFor, type Actor } from "@/lib/permissions";
import { computeRound, orderQueue, roundFloor, type QueueRow } from "@/lib/queue/order";
import { parseName } from "@/lib/name";
import { requireApproved, requireHost } from "@/server/auth/actor";
import type { Tx } from "@/server/db/client";
import { catalogContributions, karaokeVersions, participants, reservations, rooms } from "@/server/db/schema";
import { AppError, forbidden } from "@/server/errors";
import type { Applied, RoomRow } from "@/server/mutations";
import { MAX_PARTICIPANTS } from "@/server/rooms/join";
import type { ReserveInput, VideoSource } from "./schema";
import { assertNoDuplicate, resolveVideo, type ResolvedVideo } from "./video";

const missing = () => new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
const personGone = () => new AppError(404, "PERSON_NOT_FOUND", "That person isn’t in this party.");

export const loadQueueRows = (tx: Tx, roomId: string): Promise<(QueueRow & { requesterId: string })[]> =>
  tx
    .select({ id: reservations.id, performerId: reservations.performerId, requesterId: reservations.requesterId, status: reservations.status, round: reservations.round, manualRank: reservations.manualRank, pinnedNext: reservations.pinnedNext, createdSeq: reservations.createdSeq })
    .from(reservations)
    .where(eq(reservations.roomId, roomId));

/** Host adds a singer who has no phone. Names may repeat; they count toward the party size. */
export async function createPhonelessSinger(tx: Tx, actor: Actor, rawName: string): Promise<Applied<{ participantId: string }>> {
  requireHost(actor);
  const name = parseName(rawName);
  if (!name.ok) throw new AppError(422, "INVALID", name.reason);
  const [{ value: people }] = await tx.select({ value: count() }).from(participants).where(and(eq(participants.roomId, actor.roomId), isNull(participants.removedAt), ne(participants.role, "STAGE")));
  if (people >= MAX_PARTICIPANTS) throw new AppError(422, "ROOM_FULL", `This party already has ${MAX_PARTICIPANTS} people.`);
  const [row] = await tx.insert(participants).values({ roomId: actor.roomId, displayName: name.name, role: "GUEST", hasPhone: false }).returning({ id: participants.id });
  return { result: { participantId: row.id }, event: { type: "participant.joined", payload: { participantId: row.id } } };
}

async function resolvePerformer(tx: Tx, actor: Actor, input: ReserveInput): Promise<string> {
  if (input.newPerformerName !== undefined) {
    const { result } = await createPhonelessSinger(tx, actor, input.newPerformerName);
    return result.participantId;
  }
  const performerId = input.performerId ?? actor.participantId;
  if (!canReserveFor(actor, performerId)) throw forbidden("You can only reserve songs for yourself.");
  const [person] = await tx
    .select({ role: participants.role, approval: participants.approval })
    .from(participants)
    .where(and(eq(participants.id, performerId), eq(participants.roomId, actor.roomId), isNull(participants.removedAt)));
  if (!person || person.role === "STAGE" || person.approval !== "APPROVED") throw personGone();
  return performerId;
}

async function contribute(tx: Tx, video: ResolvedVideo, note: NonNullable<ReserveInput["contribute"]>): Promise<void> {
  if (video.versionId) return;
  const [known] = await tx.select({ id: karaokeVersions.id }).from(karaokeVersions).where(eq(karaokeVersions.videoId, video.videoId));
  if (known) return;
  await tx
    .insert(catalogContributions)
    .values({ videoId: video.videoId, suggestedTitle: note.title || null, suggestedArtist: note.artist || null, suggestedVersion: note.version || null })
    .onConflictDoNothing();
}

/** Reserve a song for a performer. `rooms.seq` is bumped under the room lock, so concurrent submits get distinct, ordered `created_seq`. */
export async function reserve(tx: Tx, room: RoomRow, actor: Actor, input: ReserveInput): Promise<Applied<{ id: string; position: number | null; performerId: string }>> {
  await requireApproved(tx, actor);
  if (!room.settings.reservationsOpen && actor.role !== "HOST") throw new AppError(409, "RESERVATIONS_CLOSED", "The host has paused reservations.");
  const video = await resolveVideo(tx, input);
  const performerId = await resolvePerformer(tx, actor, input);

  const rows = await loadQueueRows(tx, room.id);
  const mine = rows.filter((r) => r.performerId === performerId);
  const waiting = mine.filter((r) => r.status === "PENDING" || r.status === "NEEDS_REPLACEMENT").length;
  if (actor.role !== "HOST" && waiting >= room.settings.maxPending) {
    throw new AppError(409, "LIMIT_REACHED", `You already have ${waiting} songs waiting. Wait for one to be sung first.`);
  }
  await assertNoDuplicate(tx, room.id, video, input.allowDuplicate);

  const createdSeq = room.seq + 1;
  await tx.update(rooms).set({ seq: createdSeq }).where(eq(rooms.id, room.id));
  const round = computeRound(mine, roundFloor(rows));
  const [row] = await tx
    .insert(reservations)
    .values({ roomId: room.id, requesterId: actor.participantId, performerId, videoId: video.videoId, versionId: video.versionId, title: video.title, channel: video.channel, thumbnailUrl: video.thumbnailUrl, createdSeq, round })
    .returning({ id: reservations.id });
  if (input.contribute) await contribute(tx, video, input.contribute);

  const added: QueueRow = { id: row.id, performerId, status: "PENDING", round, manualRank: null, pinnedNext: false, createdSeq };
  const position = orderQueue([...rows, added], room.settings.queueMode).findIndex((r) => r.id === row.id) + 1;
  return { result: { id: row.id, position, performerId }, event: { type: "reservation.created", payload: { reservationId: row.id, performerId } } };
}

/** A song the caller may change: theirs (asked for or singing) or any, for the host. */
async function loadOwn(tx: Tx, actor: Actor, reservationId: string) {
  await requireApproved(tx, actor);
  const [row] = await tx.select().from(reservations).where(and(eq(reservations.id, reservationId), eq(reservations.roomId, actor.roomId)));
  if (!row) throw missing();
  if (!canModifyReservation(actor, row)) throw forbidden("You can only change your own songs.");
  return row;
}

/** Swap the video, keeping id, `created_seq`, round, manual rank and pin: the singer keeps their place. */
export async function replaceReservation(tx: Tx, actor: Actor, reservationId: string, source: VideoSource): Promise<Applied<{ id: string }>> {
  const row = await loadOwn(tx, actor, reservationId);
  if (row.status !== "PENDING" && row.status !== "NEEDS_REPLACEMENT") throw new AppError(409, "NOT_REPLACEABLE", "That song can’t be replaced anymore.");
  const video = await resolveVideo(tx, source);
  await assertNoDuplicate(tx, row.roomId, video, source.allowDuplicate, row.id);
  await tx
    .update(reservations)
    .set({ videoId: video.videoId, versionId: video.versionId, title: video.title, channel: video.channel, thumbnailUrl: video.thumbnailUrl, status: "PENDING", failure: null })
    .where(eq(reservations.id, row.id));
  return { result: { id: row.id }, event: { type: "reservation.replaced", payload: { reservationId: row.id } } };
}

/** Cancel a waiting song; the same performer's later waiting songs move one round earlier (stored rounds, never recomputed). */
export async function cancelReservation(tx: Tx, actor: Actor, reservationId: string): Promise<Applied<{ id: string }>> {
  const row = await loadOwn(tx, actor, reservationId);
  if (row.status === "CANCELLED") return { result: { id: row.id }, event: null };
  if (row.status !== "PENDING" && row.status !== "NEEDS_REPLACEMENT") throw new AppError(409, "NOT_CANCELLABLE", "That song is already being sung.");
  await tx.update(reservations).set({ status: "CANCELLED", pinnedNext: false, finishedAt: sql`now()` }).where(eq(reservations.id, row.id));
  if (row.status === "PENDING") {
    await tx
      .update(reservations)
      .set({ round: sql`GREATEST(round - 1, 0)` })
      .where(and(eq(reservations.roomId, row.roomId), eq(reservations.performerId, row.performerId), eq(reservations.status, "PENDING"), sql`created_seq > ${row.createdSeq}`));
  }
  return { result: { id: row.id }, event: { type: "reservation.cancelled", payload: { reservationId: row.id, performerId: row.performerId } } };
}
