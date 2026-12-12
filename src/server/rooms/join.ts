import { and, count, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { isJoinCode, normalizeCode } from "@/lib/join-code";
import { issueCredential, issueRecoveryCode } from "@/server/auth/issue";
import type { Db } from "@/server/db/client";
import { participants, rooms } from "@/server/db/schema";
import { AppError, closed, locked } from "@/server/errors";
import { commitEvent } from "@/server/mutations";

export const MAX_PARTICIPANTS = 200;

export interface InviteInfo {
  roomId: string;
  name: string;
  status: "OPEN" | "LOCKED" | "CLOSED";
  people: number;
}

/** What an invite link may reveal before joining: the party's name and how many are in it. */
export async function findInvite(db: Db, rawCode: string): Promise<InviteInfo | null> {
  const code = normalizeCode(rawCode);
  if (!isJoinCode(code)) return null;
  const [row] = await db
    .select({
      roomId: rooms.id,
      name: rooms.name,
      status: rooms.status,
      // Qualified by hand: drizzle renders ${rooms.id} unqualified here, which binds to p.id inside the subquery.
      people: sql<number>`(SELECT count(*)::int FROM participants p WHERE p.room_id = "rooms"."id" AND p.removed_at IS NULL AND p.role <> 'STAGE' AND p.approval = 'APPROVED')`,
    })
    .from(rooms)
    // Past its expiry: treated as unknown, even before cleanup removes it.
    .where(and(eq(rooms.code, code), gt(rooms.expiresAt, sql`now()`)));
  return row ?? null;
}

export interface Joined {
  roomId: string;
  participantId: string;
  token: string;
  recoveryCode: string;
}

const noMatch = () => new AppError(404, "INVITE_NOT_FOUND", "That code doesn’t match a party. Check it with the host.");

/**
 * A guest joins with the room code and a display name. The invitation only ever creates GUEST credentials. Names may
 * repeat; identity is the new participant id. A locked or ended room refuses with a plain message.
 */
export async function joinRoom(db: Db, rawCode: string, displayName: string, expectedRoomId?: string): Promise<Joined> {
  const code = normalizeCode(rawCode);
  if (!isJoinCode(code)) throw noMatch();
  return db.transaction(async (tx) => {
    const [room] = await tx.select().from(rooms).where(eq(rooms.code, code)).for("update");
    if (!room || room.expiresAt.getTime() <= Date.now() || (expectedRoomId && room.id !== expectedRoomId)) throw noMatch();
    if (room.status === "CLOSED") throw closed();
    if (room.status === "LOCKED") throw locked();
    const [{ value: people }] = await tx.select({ value: count() }).from(participants).where(and(eq(participants.roomId, room.id), isNull(participants.removedAt), ne(participants.role, "STAGE")));
    if (people >= MAX_PARTICIPANTS) throw new AppError(422, "ROOM_FULL", `This party already has ${MAX_PARTICIPANTS} people.`);

    const approval = room.settings.guestApproval ? "PENDING" : "APPROVED";
    const [guest] = await tx.insert(participants).values({ roomId: room.id, displayName, role: "GUEST", approval }).returning({ id: participants.id });
    const token = await issueCredential(tx, room.id, guest.id, "GUEST");
    const recoveryCode = await issueRecoveryCode(tx, room.id, guest.id);
    await commitEvent(tx, room, { type: "participant.joined", payload: { participantId: guest.id } });
    return { roomId: room.id, participantId: guest.id, token, recoveryCode };
  });
}
