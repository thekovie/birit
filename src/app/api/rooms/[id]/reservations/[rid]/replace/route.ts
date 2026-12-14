import { getDb } from "@/server/db/client";
import { isUuid, requireApproved } from "@/server/auth/actor";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { replaceReservation } from "@/server/reservations/reserve";
import { videoSourceSchema } from "@/server/reservations/schema";
import { AppError } from "@/server/errors";
import { limitVideoCheck } from "@/server/limits";
import { getVideoMeta } from "@/server/youtube/oembed";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; rid: string }> }) {
  return handle(request, async () => {
    const { id, rid } = await params;
    const actor = await requireActor(id);
    if (!isUuid(rid)) throw new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
    const body = await readJson(request, videoSourceSchema);
    await requireApproved(getDb(), actor);
    if (body.videoId) {
      limitVideoCheck(actor);
      await getVideoMeta(getDb(), body.videoId);
    }
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `reservation.replace:${rid}` }, (tx, _room, a) => replaceReservation(tx, a, rid, body));
    return ok(result);
  });
}
