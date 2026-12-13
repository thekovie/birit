import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { disconnectStage } from "@/server/stage/pairing";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "stage.disconnect" }, (tx, _room, a) => disconnectStage(tx, a));
    return ok(result);
  });
}
