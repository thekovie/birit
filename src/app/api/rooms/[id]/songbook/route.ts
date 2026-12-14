import { z } from "zod";
import { requireApproved } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { handle, ok, requireActor } from "@/server/http";
import { limitSearch } from "@/server/limits";
import { cleanText } from "@/server/reservations/schema";
import { reservedTonight, searchSongbook } from "@/server/reservations/songbook";

export const dynamic = "force-dynamic";

const query = z.object({ q: cleanText(100).default(""), category: cleanText(40).default("") });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    await requireApproved(getDb(), actor);
    limitSearch(actor);
    const url = new URL(request.url);
    const { q, category } = query.parse({ q: url.searchParams.get("q") ?? undefined, category: url.searchParams.get("category") ?? undefined });
    const songs = await searchSongbook(getDb(), q, category);
    return ok({ songs, reservedTonight: q ? [] : await reservedTonight(getDb(), actor.roomId) });
  });
}
