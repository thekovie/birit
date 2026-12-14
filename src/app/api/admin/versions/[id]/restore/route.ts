import { restoreVersion } from "@/server/admin/moderation";
import { requireAdmin } from "@/server/admin/session";
import { getDb } from "@/server/db/client";
import { handle, ok } from "@/server/http";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    await requireAdmin();
    await restoreVersion(getDb(), (await params).id);
    return ok({ restored: true });
  });
}
