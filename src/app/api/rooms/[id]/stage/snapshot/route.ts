import { getDb } from "@/server/db/client";
import { handle, ok, requireStage } from "@/server/http";
import { limitReads } from "@/server/limits";
import { getStageSnapshot } from "@/server/rooms/snapshot";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireStage((await params).id);
    limitReads(actor);
    return ok(await getStageSnapshot(getDb(), actor));
  });
}
