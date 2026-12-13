import { getDb } from "@/server/db/client";
import { isUuid } from "@/server/auth/actor";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { cancelReservation } from "@/server/reservations/reserve";
import { AppError } from "@/server/errors";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; rid: string }> }) {
  return handle(request, async () => {
    const { id, rid } = await params;
    const actor = await requireActor(id);
    if (!isUuid(rid)) throw new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `reservation.cancel:${rid}` }, (tx, _room, a) => cancelReservation(tx, a, rid));
    return ok(result);
  });
}
