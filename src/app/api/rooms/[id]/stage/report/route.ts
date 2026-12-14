import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireStage } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { applyReport, reportSchema } from "@/server/playback/stage-reports";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireStage((await params).id);
    const report = await readJson(request, reportSchema);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: `stage.report:${report.kind}:${report.runNo}` }, (tx, _room, a) => applyReport(tx, a, report));
    return ok(result);
  });
}
