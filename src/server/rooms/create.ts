import { sql } from "drizzle-orm";
import { getEnv } from "@/env";
import { DEFAULT_SETTINGS, type RoomSettings } from "@/lib/settings";
import { hashToken, newToken, randomJoinCode } from "@/server/auth/credentials";
import { issueCredential, issueRecoveryCode } from "@/server/auth/issue";
import type { Db, Tx } from "@/server/db/client";
import { invites, participants, roomEvents, rooms } from "@/server/db/schema";

const MAX_CODE_ATTEMPTS = 8;
export const INVITE_DAYS = 7;

export interface CreatedRoom {
  roomId: string;
  participantId: string;
  /** Raw host credential: goes into the HttpOnly cookie and nowhere else. */
  token: string;
  /** Shown to the host once. */
  recoveryCode: string;
}

export function isCodeClash(error: unknown): boolean {
  const cause = (error as { cause?: { constraint_name?: string } }).cause;
  return cause?.constraint_name === "rooms_code_uq";
}

/** A new invite token row (the old ones, if any, are revoked by the caller). The raw token is not shown anywhere yet. */
export async function insertInvite(tx: Tx, roomId: string): Promise<void> {
  await tx.insert(invites).values({ tokenHash: hashToken(newToken()), roomId, expiresAt: sql`now() + make_interval(days => ${INVITE_DAYS})` });
}

async function insertRoom(tx: Tx, hostName: string, roomName: string, settings: RoomSettings): Promise<CreatedRoom> {
  const [room] = await tx
    .insert(rooms)
    .values({ code: randomJoinCode(), name: roomName, settings, revision: 1, expiresAt: sql`now() + make_interval(hours => ${getEnv().ROOM_IDLE_HOURS})` })
    .returning({ id: rooms.id });
  const [host] = await tx.insert(participants).values({ roomId: room.id, displayName: hostName, role: "HOST" }).returning({ id: participants.id });
  const token = await issueCredential(tx, room.id, host.id, "HOST");
  const recoveryCode = await issueRecoveryCode(tx, room.id, host.id);
  await insertInvite(tx, room.id);
  // Nobody is subscribed yet, so the first event is written directly rather than through commitEvent.
  await tx.insert(roomEvents).values({ roomId: room.id, revision: 1, eventType: "room.created", payload: {} });
  return { roomId: room.id, participantId: host.id, token, recoveryCode };
}

/** "Create a party": the room, its host, the host's credential and recovery code, in one transaction. */
export async function createRoom(db: Db, input: { hostName: string; roomName: string; settings?: Partial<RoomSettings> }): Promise<CreatedRoom> {
  const settings = { ...DEFAULT_SETTINGS, ...input.settings };
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction((tx) => insertRoom(tx, input.hostName, input.roomName, settings));
    } catch (error) {
      // 32^6 codes: a clash is rare; try a fresh code a few times before giving up.
      if (isCodeClash(error) && attempt < MAX_CODE_ATTEMPTS) continue;
      throw error;
    }
  }
}
