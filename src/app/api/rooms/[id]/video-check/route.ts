import { eq } from "drizzle-orm";
import { z } from "zod";
import { parseYouTubeUrl } from "@/lib/youtube";
import { requireApproved } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { catalogContributions, karaokeVersions } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { handle, ok, readJson, requireActor } from "@/server/http";
import { limitVideoCheck } from "@/server/limits";
import { findDuplicate } from "@/server/reservations/video";
import { getVideoMeta } from "@/server/youtube/oembed";

const body = z.object({ url: z.string().max(500) });

const WHY = {
  not_youtube: "That isn’t a YouTube link.",
  playlist_only: "That link is a playlist. Open one video and copy its link.",
  shorts: "Shorts can’t be used here. Pick a regular video.",
  malformed: "That doesn’t look like a video link.",
  invalid_id: "That doesn’t look like a video link.",
} as const;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, async () => {
    const actor = await requireActor((await params).id);
    await requireApproved(getDb(), actor);
    limitVideoCheck(actor);
    const { url } = await readJson(request, body);
    const parsed = parseYouTubeUrl(url);
    if (!parsed.ok) throw new AppError(422, `LINK_${parsed.reason.toUpperCase()}`, WHY[parsed.reason]);
    const db = getDb();
    const meta = await getVideoMeta(db, parsed.videoId);
    const duplicateOf = await findDuplicate(db, actor.roomId, parsed.videoId);
    const [known] = await db.select({ id: karaokeVersions.id }).from(karaokeVersions).where(eq(karaokeVersions.videoId, parsed.videoId));
    const [suggested] = await db.select({ id: catalogContributions.id }).from(catalogContributions).where(eq(catalogContributions.videoId, parsed.videoId));
    return ok({
      videoId: meta.videoId,
      title: meta.title ?? undefined,
      channel: meta.channel ?? undefined,
      thumbnailUrl: meta.thumbnailUrl,
      status: meta.status,
      duplicateOf: duplicateOf ?? undefined,
      inCatalog: Boolean(known || suggested),
    });
  });
}
