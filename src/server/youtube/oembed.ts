import { eq, sql } from "drizzle-orm";
import { thumbnailUrl, isVideoId } from "@/lib/youtube";
import type { Db } from "@/server/db/client";
import { videoMetadataCache } from "@/server/db/schema";

/** `unknown`: YouTube didn't answer (5xx, timeout); not cached, so the next check asks again. */
export type VideoStatus = "ok" | "invalid" | "gone" | "embed_off" | "unknown";

export interface VideoMeta {
  videoId: string;
  title: string | null;
  channel: string | null;
  thumbnailUrl: string;
  status: VideoStatus;
}

const TIMEOUT_MS = 3000;
/** Operators and the e2e suite can point this at a local stand-in; the video id is still the only thing sent. */
const oembedBase = () => process.env.OEMBED_URL ?? "https://www.youtube.com/oembed";
const MAX_AGE_DAYS = 30;

/** A video YouTube says doesn't exist or is private can never be reserved. `ok` is not proof it can be embedded. */
export const isBlocked = (status: VideoStatus) => status === "invalid" || status === "gone";

async function fetchOembed(videoId: string): Promise<Omit<VideoMeta, "videoId" | "thumbnailUrl">> {
  // Built from the validated id, never from the user's URL.
  const url = `${oembedBase()}?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  const unknown = { title: null, channel: null, status: "unknown" as const };
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return unknown;
  }
  const none = { title: null, channel: null };
  if (response.status === 400) return { ...none, status: "invalid" };
  if (response.status === 404) return { ...none, status: "gone" };
  if (response.status === 401 || response.status === 403) return { ...none, status: "embed_off" };
  if (response.status !== 200) return unknown;
  const body = (await response.json().catch(() => null)) as { title?: unknown; author_name?: unknown } | null;
  return { title: typeof body?.title === "string" ? body.title : null, channel: typeof body?.author_name === "string" ? body.author_name : null, status: "ok" };
}

/** Metadata for a video id: from the cache while fresh, else from oEmbed (and cached, unless YouTube didn't answer). */
export async function getVideoMeta(db: Db, videoId: string): Promise<VideoMeta> {
  if (!isVideoId(videoId)) return { videoId, title: null, channel: null, thumbnailUrl: thumbnailUrl(videoId), status: "invalid" };
  const [cached] = await db.select().from(videoMetadataCache).where(eq(videoMetadataCache.videoId, videoId));
  if (cached && Date.now() - cached.fetchedAt.getTime() < MAX_AGE_DAYS * 86_400_000) {
    return { videoId, title: cached.title, channel: cached.channel, thumbnailUrl: cached.thumbnailUrl, status: cached.oembedStatus };
  }
  const fresh = await fetchOembed(videoId);
  const thumb = thumbnailUrl(videoId);
  if (fresh.status === "unknown") return cached ? { videoId, title: cached.title, channel: cached.channel, thumbnailUrl: thumb, status: cached.oembedStatus } : { videoId, ...fresh, thumbnailUrl: thumb };
  await db
    .insert(videoMetadataCache)
    .values({ videoId, title: fresh.title, channel: fresh.channel, thumbnailUrl: thumb, oembedStatus: fresh.status })
    .onConflictDoUpdate({ target: videoMetadataCache.videoId, set: { title: fresh.title, channel: fresh.channel, oembedStatus: fresh.status, fetchedAt: sql`now()` } });
  return { videoId, ...fresh, thumbnailUrl: thumb };
}
