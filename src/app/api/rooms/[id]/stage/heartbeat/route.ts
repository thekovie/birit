import { getDb } from "@/server/db/client";
import { handle, ok, requireStage } from "@/server/http";
import { limitMutations } from "@/server/limits";
import { heartbeat } from "@/server/playback/stage-reports";

/** Every ~15 s. `connected: false` means the lease had already lapsed: call `start` again. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireStage((await params).id);
    limitMutations(actor);
    return ok(await heartbeat(getDb(), actor));
  });
}
