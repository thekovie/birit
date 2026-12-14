import { getDb } from "@/server/db/client";
import { requireHost } from "@/server/auth/actor";
import { handle, idempotencyKey, ok, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { regenerateInvite } from "@/server/rooms/invite";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    requireHost(actor);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "invite.regenerate" }, (tx, room) => regenerateInvite(tx, room));
    return ok(result);
  });
}
