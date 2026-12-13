import { getDb } from "@/server/db/client";
import { handle, idempotencyKey, ok, readJson, requireActor } from "@/server/http";
import { runMutation } from "@/server/mutations";
import { settingsPatchSchema, updateSettings } from "@/server/rooms/host-controls";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    const patch = await readJson(request, settingsPatchSchema);
    const { result } = await runMutation(getDb(), actor, { idempotencyKey: idempotencyKey(request), type: "room.settings" }, (tx, room, a) => updateSettings(tx, room, a, patch));
    return ok(result);
  });
}
