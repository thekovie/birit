import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, requireStage } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { startStage } from "@/server/playback/stage-reports";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireStage((await params).id);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "stage.start" }, (tx, _room, a) => startStage(tx, a));
    return ok(result);
  });
}
