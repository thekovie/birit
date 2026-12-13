import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { credentials, participants, recoveryCodes, reservations } from "@/server/db/schema";
import { AppError, forbidden } from "@/server/errors";
import { settle } from "@/server/playback/coordinator";
import type { Applied } from "@/server/mutations";
import type { Actor } from "@/lib/permissions";

const gone = () => new AppError(404, "PERSON_NOT_FOUND", "That person isn’t in this party.");

async function guestOf(tx: Tx, actor: Actor, participantId: string) {
  const [person] = await tx
    .select({ id: participants.id, role: participants.role, approval: participants.approval })
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.roomId, actor.roomId), isNull(participants.removedAt)));
  if (!person) throw gone();
  if (person.role !== "GUEST") throw forbidden("You can’t remove the host.");
  return person;
}

/** Their credentials and recovery codes stop working and the row is marked removed: host lists drop it. */
async function revokeSeat(tx: Tx, participantId: string, approval?: "REJECTED") {
  await tx.update(participants).set({ removedAt: sql`now()`, ...(approval ? { approval } : {}) }).where(eq(participants.id, participantId));
  await tx.update(credentials).set({ revokedAt: sql`now()` }).where(and(eq(credentials.participantId, participantId), isNull(credentials.revokedAt)));
  await tx.update(recoveryCodes).set({ usedAt: sql`now()` }).where(and(eq(recoveryCodes.participantId, participantId), isNull(recoveryCodes.usedAt)));
}

/** Host removes a guest: their seat is revoked and their waiting songs are cancelled. Their open stream receives `session.revoked`. */
export async function removeGuest(tx: Tx, actor: Actor, participantId: string): Promise<Applied<{ removed: true }>> {
  await guestOf(tx, actor, participantId);
  await revokeSeat(tx, participantId);
  await tx
    .update(reservations)
    .set({ status: "CANCELLED", pinnedNext: false, finishedAt: sql`now()` })
    .where(and(eq(reservations.performerId, participantId), inArray(reservations.status, ["PENDING", "NEEDS_REPLACEMENT"])));
  return settle(tx, actor.roomId, { result: { removed: true as const }, event: { type: "participant.removed", payload: { participantId, reason: "removed" } } });
}

/** Host lets a waiting guest in. Approving someone already approved changes nothing. */
export async function approveGuest(tx: Tx, actor: Actor, participantId: string): Promise<Applied<{ approved: true }>> {
  const person = await guestOf(tx, actor, participantId);
  if (person.approval === "APPROVED") return { result: { approved: true }, event: null };
  await tx.update(participants).set({ approval: "APPROVED" }).where(eq(participants.id, participantId));
  return { result: { approved: true }, event: { type: "participant.approved", payload: { participantId } } };
}

/**
 * Host turns a waiting guest away: same revoke as a removal (a waiting guest has no songs), marked REJECTED so their
 * screen says so. Joining again by link makes a new waiting row.
 */
export async function rejectGuest(tx: Tx, actor: Actor, participantId: string): Promise<Applied<{ rejected: true }>> {
  const person = await guestOf(tx, actor, participantId);
  if (person.approval !== "PENDING") throw new AppError(409, "NOT_PENDING", "That guest is already in. Remove them instead.");
  await revokeSeat(tx, participantId, "REJECTED");
  return { result: { rejected: true }, event: { type: "participant.removed", payload: { participantId, reason: "rejected" } } };
}
