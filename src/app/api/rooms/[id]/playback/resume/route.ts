import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { resume } from "@/server/playback/host-commands";

const body = z.object({ reservationId: z.uuid() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { reservationId } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `playback.resume:${reservationId}` }, (tx, _room, a) => resume(tx, a, reservationId));
    return ok(result);
  });
}
