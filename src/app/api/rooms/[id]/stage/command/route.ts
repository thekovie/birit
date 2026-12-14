import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireStage } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { pause, restart, resume, skip } from "@/server/playback/host-commands";

const body = z.object({ kind: z.enum(["pause", "resume", "restart", "skip"]), reservationId: z.uuid() });
const run = { pause, resume, restart, skip };

/** The stage's keyboard fallback when the host's phone is out of reach: four commands, lease holder only. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireStage((await params).id);
    const { kind, reservationId } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `stage.command:${kind}:${reservationId}` }, (tx, _room, a) => run[kind](tx, a, reservationId, "stage"));
    return ok(result);
  });
}
