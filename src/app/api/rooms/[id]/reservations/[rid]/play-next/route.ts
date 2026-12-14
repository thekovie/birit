import { getDb } from "@/server/db/client";
import { isUuid } from "@/server/auth/actor";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { hostPlayNext } from "@/server/reservations/host";
import { AppError } from "@/server/errors";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; rid: string }> }) {
  return handle(request, async () => {
    const { id, rid } = await params;
    const actor = await requireActor(id);
    if (!isUuid(rid)) throw new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `queue.play_next:${rid}` }, (tx, room, a) => hostPlayNext(tx, room, a, rid));
    return ok(result);
  });
}
