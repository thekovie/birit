import { getDb } from "@/server/db/client";
import { handle, ok, requireActor } from "@/server/http";
import { limitReads } from "@/server/limits";
import { getSnapshot } from "@/server/rooms/snapshot";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    limitReads(actor);
    return ok(await getSnapshot(getDb(), actor));
  });
}
