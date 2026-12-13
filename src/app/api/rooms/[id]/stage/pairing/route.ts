import { getDb } from "@/server/db/client";
import { handle, ok, requireActor } from "@/server/http";
import { limitMutations } from "@/server/limits";
import { createPairingCode } from "@/server/stage/pairing";

/** Host: a fresh 6-digit code for connecting a stage screen. The code is shown once and never stored in the clear. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    limitMutations(actor);
    return ok(await createPairingCode(getDb(), actor), 201);
  });
}
