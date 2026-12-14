import { z } from "zod";
import { getDb } from "@/server/db/client";
import { handle, ok, readJson, requireStage } from "@/server/http";
import { limitMutations } from "@/server/limits";
import { savePosition } from "@/server/playback/stage-reports";

const body = z.object({ runNo: z.number().int(), positionS: z.number().finite().min(0).max(100_000), durationS: z.number().finite().min(0).max(100_000).optional() });

/** Where the song is, every ~10 s. No revision and no event, so it costs the phones nothing. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireStage((await params).id);
    limitMutations(actor);
    return ok(await savePosition(getDb(), actor, await readJson(request, body)));
  });
}
