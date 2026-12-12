import type { Tx } from "@/server/db/client";
import { credentials, recoveryCodes } from "@/server/db/schema";
import type { Role } from "@/lib/permissions";
import { hashToken, newToken, randomRecoveryCode } from "./credentials";

/** A session credential for a participant: the raw token goes into their cookie and nowhere else. */
export async function issueCredential(tx: Tx, roomId: string, participantId: string, type: Role): Promise<string> {
  const token = newToken();
  await tx.insert(credentials).values({ hash: hashToken(token), roomId, participantId, type });
  return token;
}

/** A recovery code, stored hashed. The raw code is returned once, for the person to keep. */
export async function issueRecoveryCode(tx: Tx, roomId: string, participantId: string): Promise<string> {
  const code = randomRecoveryCode();
  await tx.insert(recoveryCodes).values({ hash: hashToken(code), roomId, participantId });
  return code;
}
