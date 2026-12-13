import { randomInt } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { requireHost } from "@/server/auth/actor";
import { hashToken } from "@/server/auth/credentials";
import { issueCredential } from "@/server/auth/issue";
import type { Db } from "@/server/db/client";
import { credentials, participants, rooms, stagePairings } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { commitEvent } from "@/server/mutations";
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

    const replaced = await tx
      .update(participants)
      .set({ removedAt: sql`now()` })
      .where(and(eq(participants.roomId, room.id), eq(participants.role, "STAGE"), isNull(participants.removedAt)))
      .returning({ id: participants.id });
    for (const { id } of replaced) await tx.update(credentials).set({ revokedAt: sql`now()` }).where(and(eq(credentials.participantId, id), isNull(credentials.revokedAt)));

    const [stage] = await tx.insert(participants).values({ roomId: room.id, displayName: "Stage", role: "STAGE" }).returning({ id: participants.id });
    const token = await issueCredential(tx, room.id, stage.id, "STAGE");
    await getPlayback(tx, room.id);
    await patchPlayback(tx, room.id, { stageParticipantId: null, leaseExpiresAt: null, stageState: null });

    let revision = room.revision;
    for (const { id } of replaced) revision = await commitEvent(tx, { id: room.id, revision }, { type: "participant.removed", payload: { participantId: id } });
    await commitEvent(tx, { id: room.id, revision }, { type: "stage.paired", payload: {} });
    return { roomId: room.id, token };
  });
}

