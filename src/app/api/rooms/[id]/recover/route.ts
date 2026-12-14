import { z } from "zod";
import { clientIp } from "@/server/auth/client-ip";
import { isUuid } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { handle, ok, readJson } from "@/server/http";
import { setRoomCookie } from "@/server/rooms/cookie";
import { limitRecover } from "@/server/rooms/limiters";
import { redeemRecoveryCode } from "@/server/rooms/recovery";

const bodySchema = z.object({ code: z.string().max(20) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const roomId = (await params).id;
    const { code } = await readJson(request, bodySchema);
    limitRecover(clientIp(request.headers), roomId);
    if (!isUuid(roomId)) throw new AppError(404, "RECOVERY_INVALID", "That code didn’t work. Check it and try again.");
    const recovered = await redeemRecoveryCode(getDb(), roomId, code);
    await setRoomCookie(roomId, recovered.token);
    return ok({ id: roomId, role: recovered.role, recoveryCode: recovered.recoveryCode });
  });
}
