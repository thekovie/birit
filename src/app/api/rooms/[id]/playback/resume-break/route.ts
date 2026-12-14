import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { resumeBreak } from "@/server/playback/host-commands";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "playback.resume-break" }, (tx, _room, a) => resumeBreak(tx, a));
    return ok(result);
  });
}
