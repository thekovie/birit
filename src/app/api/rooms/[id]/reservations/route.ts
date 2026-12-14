import { requireApproved } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { reserve } from "@/server/reservations/reserve";
import { reserveSchema } from "@/server/reservations/schema";
import { limitVideoCheck } from "@/server/limits";
import { getVideoMeta } from "@/server/youtube/oembed";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const body = await readJson(request, reserveSchema);
    await requireApproved(getDb(), actor);
    // Warm the metadata cache before taking the room lock: the oEmbed call must not hold the lock. `reserve` reads the cache only.
    if (body.videoId) {
      limitVideoCheck(actor);
      await getVideoMeta(getDb(), body.videoId);
    }
    const key = idempotencyKey(request);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: key, type: "reservation.create" }, (tx, room, a) => reserve(tx, room, a, body));
    return ok(result, 201);
  });
}
