import { approveContribution, approveSchema } from "@/server/admin/moderation";
import { requireAdmin } from "@/server/admin/session";
import { getDb } from "@/server/db/client";
import { handle, ok, readJson } from "@/server/http";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    await requireAdmin();
    const input = await readJson(request, approveSchema);
    return ok(await approveContribution(getDb(), (await params).id, input));
  });
}
