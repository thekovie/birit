import { z } from "zod";
import { clientIp } from "@/server/auth/client-ip";
import { getDb } from "@/server/db/client";
import { handle, ok, readJson } from "@/server/http";
import { setStageCookie } from "@/server/rooms/cookie";
import { limitStagePair } from "@/server/rooms/limiters";
import { claimPairingCode } from "@/server/stage/pairing";

const body = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from the host’s phone.") });

/** A stage screen redeems the host's code. Gets its own cookie (never the host's) and the room to open. */
export async function POST(request: Request) {
  return handle(request, async () => {
    limitStagePair(clientIp(request.headers));
    const { code } = await readJson(request, body);
    const paired = await claimPairingCode(getDb(), code);
    await setStageCookie(paired.roomId, paired.token);
    return ok({ roomId: paired.roomId });
  });
}
