import { z } from "zod";
import { getEnv } from "@/env";
import { parseName } from "@/lib/name";
import { roomSettingsSchema } from "@/lib/settings";
import { clientIp } from "@/server/auth/client-ip";
import { createReplayStore, optionalIdempotencyKey } from "@/server/auth/replay";
import { verifyTurnstile } from "@/server/auth/turnstile";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { handle, ok, readJson } from "@/server/http";
import { createRoom, type CreatedRoom } from "@/server/rooms/create";
import { setRoomCookie } from "@/server/rooms/cookie";
import { limitCreate } from "@/server/rooms/limiters";

const bodySchema = z.object({
  hostName: z.string().max(200),
  roomName: z.string().max(200).optional(),
  settings: roomSettingsSchema.pick({ queueMode: true, maxPending: true, guestApproval: true }).partial().optional(),
  turnstileToken: z.string().max(4096).optional(),
});

const replays = () => createReplayStore<CreatedRoom>("create-room");

function name(input: string, what: string): string {
  const parsed = parseName(input);
  if (!parsed.ok) throw new AppError(422, "INVALID_NAME", `${what} must be 1 to 30 characters, with no control characters.`);
  return parsed.name;
}

export async function POST(request: Request) {
  return handle(request, async () => {
    const key = optionalIdempotencyKey(request);
    if (!key) throw new AppError(400, "IDEMPOTENCY_KEY", "Missing or invalid Idempotency-Key header.");
    const ip = clientIp(request.headers);
    const body = await readJson(request, bodySchema);
    // A retry after a lost response: same room, same cookie, no second room and no rate-limit or bot-check hit.
    const previous = replays().get(`${ip}:${key}`);
    if (previous) {
      await setRoomCookie(previous.roomId, previous.token);
      return ok({ id: previous.roomId, recoveryCode: previous.recoveryCode }, 200);
    }
    const hostName = name(body.hostName, "Your name");
    const roomName = body.roomName?.trim() ? name(body.roomName, "The party name") : `${hostName}’s Party`;
    limitCreate(ip);
    // Bot check (Cloudflare Turnstile) when configured: only a person on our own site may start a party.
    const env = getEnv();
    if (env.TURNSTILE_SECRET_KEY) {
      if (!body.turnstileToken) throw new AppError(403, "BOT_CHECK_FAILED", "Please finish the quick check first.");
      const check = await verifyTurnstile({ secret: env.TURNSTILE_SECRET_KEY, token: body.turnstileToken, ip, idempotencyKey: key, expectedHostname: new URL(env.APP_URL).hostname });
      if (!check.ok && check.reason === "unavailable") throw new AppError(503, "BOT_CHECK_UNAVAILABLE", "We couldn’t run the quick check just now. Try again in a moment.");
      if (!check.ok) throw new AppError(403, "BOT_CHECK_FAILED", "The quick check didn’t pass. Try again.");
    }
    const created = await createRoom(getDb(), { hostName, roomName, settings: body.settings });
    replays().set(`${ip}:${key}`, created);
    await setRoomCookie(created.roomId, created.token);
    return ok({ id: created.roomId, recoveryCode: created.recoveryCode }, 201);
  });
}
