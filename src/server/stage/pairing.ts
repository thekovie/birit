import { randomInt } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { requireHost } from "@/server/auth/actor";
import { hashToken } from "@/server/auth/credentials";
import { issueCredential } from "@/server/auth/issue";
import type { Db, Tx } from "@/server/db/client";
import { credentials, participants, rooms, stagePairings } from "@/server/db/schema";
import { AppError, closed } from "@/server/errors";
import { commitEvent, type Applied } from "@/server/mutations";
import { getPlayback, patchPlayback } from "@/server/playback/coordinator";
import type { Actor } from "@/lib/permissions";
import { PAIRING_MINUTES } from "@/lib/playback";

const MAX_CODE_ATTEMPTS = 5;
const sixDigits = () => String(randomInt(1_000_000)).padStart(6, "0");

/** One plain message for wrong, expired and used codes: the screen learns nothing about which. */
const badCode = () => new AppError(422, "PAIRING_CODE_INVALID", "That code didn’t work. Check the host’s phone.");

/** A new 6-digit code for this room, valid 10 minutes. It replaces any earlier one; only its hash is stored. */
export async function createPairingCode(db: Db, actor: Actor): Promise<{ code: string; expiresAt: string }> {
  requireHost(actor);
  const [room] = await db.select({ status: rooms.status }).from(rooms).where(eq(rooms.id, actor.roomId));
  if (room?.status === "CLOSED") throw closed();
  for (let attempt = 1; ; attempt++) {
    const code = sixDigits();
    try {
      const [row] = await db
        .insert(stagePairings)
        .values({ codeHash: hashToken(code), roomId: actor.roomId, expiresAt: sql`now() + make_interval(mins => ${PAIRING_MINUTES})` })
        .onConflictDoUpdate({ target: stagePairings.roomId, set: { codeHash: hashToken(code), expiresAt: sql`now() + make_interval(mins => ${PAIRING_MINUTES})`, usedAt: null } })
        .returning({ expiresAt: stagePairings.expiresAt });
      return { code, expiresAt: row.expiresAt.toISOString() };
    } catch (error) {
      // Another room holds the same code right now (1 in a million): draw again.
      const clash = (error as { cause?: { constraint_name?: string } }).cause?.constraint_name === "stage_pairings_pkey";
      if (!clash || attempt >= MAX_CODE_ATTEMPTS) throw error;
    }
  }
}

/** Removes the room's stage screen (its credential stops working) and clears the lease. Playback state is kept. */
async function dropStages(tx: Tx, roomId: string): Promise<string[]> {
  const gone = await tx
    .update(participants)
    .set({ removedAt: sql`now()` })
    .where(and(eq(participants.roomId, roomId), eq(participants.role, "STAGE"), isNull(participants.removedAt)))
    .returning({ id: participants.id });
  for (const { id } of gone) await tx.update(credentials).set({ revokedAt: sql`now()` }).where(and(eq(credentials.participantId, id), isNull(credentials.revokedAt)));
  await getPlayback(tx, roomId);
  await patchPlayback(tx, roomId, { stageParticipantId: null, leaseExpiresAt: null, stageState: null });
  return gone.map((g) => g.id);
}

/** The host turns the stage off: like a lapsed lease, re-pairing resumes the song. One stage at most is ever live. */
export async function disconnectStage(tx: Tx, actor: Actor): Promise<Applied<{ disconnected: boolean }>> {
  requireHost(actor);
  const [id] = await dropStages(tx, actor.roomId);
  if (!id) return { result: { disconnected: false }, event: null };
  return { result: { disconnected: true }, event: { type: "participant.removed", payload: { participantId: id, reason: "disconnected" } } };
}

export interface Paired {
  roomId: string;
  token: string;
}

/**
 * The stage screen redeems a code: a hidden STAGE participant and its own credential. Any earlier stage of the room is
 * removed in the same commit (its stream gets `session.revoked`). The new stage is only "paired": it takes the lease
 * when its screen taps Start.
 */
export async function claimPairingCode(db: Db, code: string): Promise<Paired> {
  const hash = hashToken(code);
  const [found] = await db.select({ roomId: stagePairings.roomId }).from(stagePairings).where(and(eq(stagePairings.codeHash, hash), isNull(stagePairings.usedAt), gt(stagePairings.expiresAt, sql`now()`)));
  if (!found) throw badCode();
  return db.transaction(async (tx) => {
    const [room] = await tx.select().from(rooms).where(eq(rooms.id, found.roomId)).for("update");
    if (!room || room.status === "CLOSED" || room.expiresAt.getTime() <= Date.now()) throw badCode();
    const claimed = await tx
      .update(stagePairings)
      .set({ usedAt: sql`now()` })
      .where(and(eq(stagePairings.codeHash, hash), isNull(stagePairings.usedAt), gt(stagePairings.expiresAt, sql`now()`)))
      .returning({ codeHash: stagePairings.codeHash });
    if (claimed.length === 0) throw badCode();

    const replaced = await dropStages(tx, room.id);

    const [stage] = await tx.insert(participants).values({ roomId: room.id, displayName: "Stage", role: "STAGE" }).returning({ id: participants.id });
    const token = await issueCredential(tx, room.id, stage.id, "STAGE");

    let revision = room.revision;
    for (const id of replaced) revision = await commitEvent(tx, { id: room.id, revision }, { type: "participant.removed", payload: { participantId: id, reason: "replaced" } });
    await commitEvent(tx, { id: room.id, revision }, { type: "stage.paired", payload: {} });
    return { roomId: room.id, token };
  });
}

