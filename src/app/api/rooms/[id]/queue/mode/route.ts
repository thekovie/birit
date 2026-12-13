import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { setQueueMode } from "@/server/reservations/host";

const body = z.object({ mode: z.enum(["fair", "fifo"]) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const { mode } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "queue.mode" }, (tx, room, a) => setQueueMode(tx, room, a, mode));
    return ok(result);
  });
}
