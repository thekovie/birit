import { z } from "zod";
import { parseName } from "@/lib/name";
import { clientIp } from "@/server/auth/client-ip";
import { createReplayStore, optionalIdempotencyKey } from "@/server/auth/replay";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { handle, ok, readJson } from "@/server/http";
import { setRoomCookie } from "@/server/rooms/cookie";
import { limitJoin } from "@/server/rooms/limiters";
import { joinRoom, type Joined } from "@/server/rooms/join";
import { isUuid } from "@/server/auth/actor";

const bodySchema = z.object({ code: z.string().max(20), name: z.string().max(200) });
const replays = () => createReplayStore<Joined>("join-room");

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const roomId = (await params).id;
    const key = optionalIdempotencyKey(request);
    if (!key) throw new AppError(400, "IDEMPOTENCY_KEY", "Missing or invalid Idempotency-Key header.");
    if (!isUuid(roomId)) throw new AppError(404, "INVITE_NOT_FOUND", "That code doesn’t match a party. Check it with the host.");
    const ip = clientIp(request.headers);
    const body = await readJson(request, bodySchema);
    const previous = replays().get(`${ip}:${roomId}:${key}`);
    if (previous) {
      await setRoomCookie(previous.roomId, previous.token);
      return ok({ id: previous.roomId, recoveryCode: previous.recoveryCode }, 200);
    }
    limitJoin(ip, roomId);
    const parsed = parseName(body.name);
    if (!parsed.ok) throw new AppError(422, "INVALID_NAME", "Your name must be 1 to 30 characters, with no control characters.");
    const joined = await joinRoom(getDb(), body.code, parsed.name, roomId);
    replays().set(`${ip}:${roomId}:${key}`, joined);
    await setRoomCookie(joined.roomId, joined.token);
    return ok({ id: joined.roomId, recoveryCode: joined.recoveryCode }, 201);
  });
}
