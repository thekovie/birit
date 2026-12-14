import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { hostResetRotation } from "@/server/reservations/host";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "queue.reset" }, (tx, room, a) => hostResetRotation(tx, room, a));
    return ok(result);
  });
}
