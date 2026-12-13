import { getDb } from "@/server/db/client";
import { isUuid, requireHost } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { approveGuest } from "@/server/rooms/people";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; pid: string }> }) {
  return handle(request, async () => {
    const { id, pid } = await params;
    const actor = await requireActor(id);
    requireHost(actor);
    if (!isUuid(pid)) throw new AppError(404, "PERSON_NOT_FOUND", "That person isn’t in this party.");
    // Key bound to the target: reuse on another person must be refused, never replayed.
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `participant.approve:${pid}` }, (tx, _room, a) => approveGuest(tx, a, pid));
    return ok(result);
  });
}
