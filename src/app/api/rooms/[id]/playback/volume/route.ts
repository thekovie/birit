import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { setVolume } from "@/server/playback/host-commands";

const body = z.object({ level: z.number().int().min(0).max(100) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { level } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `playback.volume:${level}` }, (tx, _room, a) => setVolume(tx, a, level));
    return ok(result);
  });
}
