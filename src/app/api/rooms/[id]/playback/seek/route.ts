import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { seek } from "@/server/playback/host-commands";

const body = z.object({ reservationId: z.uuid(), positionS: z.number().finite().min(0).max(100_000) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { reservationId, positionS } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `playback.seek:${reservationId}` }, (tx, _room, a) => seek(tx, a, reservationId, positionS));
    return ok(result);
  });
}
