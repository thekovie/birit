import { z } from "zod";
import { getDb } from "@/server/db/client";
import { isUuid } from "@/server/auth/actor";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { hostMove } from "@/server/reservations/host";
import { AppError } from "@/server/errors";

const body = z.object({ direction: z.enum(["up", "down"]) });

export async function POST(request: Request, { params }: { params: Promise<{ id: string; rid: string }> }) {
  return handle(request, async () => {
    const { id, rid } = await params;
    const actor = await requireActor(id);
    if (!isUuid(rid)) throw new AppError(404, "RESERVATION_NOT_FOUND", "That song isn’t in the queue.");
    const { direction } = await readJson(request, body);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `queue.move:${rid}` }, (tx, room, a) => hostMove(tx, room, a, rid, direction));
    return ok(result);
  });
}
