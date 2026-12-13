import { getDb } from "@/server/db/client";
import { isUuid } from "@/server/auth/actor";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { hostDefer } from "@/server/reservations/host";
import { AppError } from "@/server/errors";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; pid: string }> }) {
  return handle(request, async () => {
    const { id, pid } = await params;
    const actor = await requireActor(id);
    if (!isUuid(pid)) throw new AppError(404, "PERSON_NOT_FOUND", "That person isn’t in this party.");
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `queue.defer:${pid}` }, (tx, room, a) => hostDefer(tx, room, a, pid));
    return ok(result);
  });
}
