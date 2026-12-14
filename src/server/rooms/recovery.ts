import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { isRecoveryCode, normalizeCode } from "@/lib/join-code";
import { hashToken } from "@/server/auth/credentials";
import { issueCredential, issueRecoveryCode } from "@/server/auth/issue";
import type { Db } from "@/server/db/client";
import { credentials, participants, recoveryCodes, rooms } from "@/server/db/schema";
import { AppError } from "@/server/errors";

export interface Recovered {
  participantId: string;
  role: "HOST" | "GUEST";
  /** The new cookie value. */
  token: string;
  /** The code that replaces the one just used. */
  recoveryCode: string;
}

const invalid = () => new AppError(404, "RECOVERY_INVALID", "That code didn’t work. Check it and try again.");

// Claimed with a conditional UPDATE so two simultaneous taps cannot both win. The new credential takes the
// participant's own role: a guest's code must never yield host.
export async function redeemRecoveryCode(db: Db, roomId: string, rawCode: string): Promise<Recovered> {
  const code = normalizeCode(rawCode);
  if (!isRecoveryCode(code)) throw invalid();
  return db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(recoveryCodes)
      .set({ usedAt: sql`now()` })
      .where(and(eq(recoveryCodes.hash, hashToken(code)), eq(recoveryCodes.roomId, roomId), isNull(recoveryCodes.usedAt)))
      .returning({ participantId: recoveryCodes.participantId });
    if (!claimed) throw invalid();
    const [person] = await tx
      .select({ role: participants.role, removedAt: participants.removedAt })
      .from(participants)
      .innerJoin(rooms, and(eq(rooms.id, participants.roomId), gt(rooms.expiresAt, sql`now()`)))
      .where(eq(participants.id, claimed.participantId));
    // Throwing rolls the claim back too.
    if (!person || person.removedAt || person.role === "STAGE") throw invalid();
    await tx.update(credentials).set({ revokedAt: sql`now()` }).where(and(eq(credentials.participantId, claimed.participantId), isNull(credentials.revokedAt)));
    await tx.update(recoveryCodes).set({ usedAt: sql`now()` }).where(and(eq(recoveryCodes.participantId, claimed.participantId), isNull(recoveryCodes.usedAt)));
    const token = await issueCredential(tx, roomId, claimed.participantId, person.role);
    const recoveryCode = await issueRecoveryCode(tx, roomId, claimed.participantId);
    return { participantId: claimed.participantId, role: person.role, token, recoveryCode };
  });
}
