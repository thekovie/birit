import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireStage } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { acknowledge } from "@/server/playback/stage-reports";

const body = z.object({ commandId: z.uuid() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireStage((await params).id);
    const { commandId } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `stage.ack:${commandId}` }, (tx, _room, a) => acknowledge(tx, a, commandId));
    return ok(result);
  });
}
