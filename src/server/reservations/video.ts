import { and, eq, inArray, ne } from "drizzle-orm";
import { thumbnailUrl, isVideoId } from "@/lib/youtube";
import type { Db, Tx } from "@/server/db/client";
import { karaokeVersions, participants, reservations, songs, videoMetadataCache } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import type { VideoSource } from "./schema";

/** Songs still waiting or in progress: the ones a second reservation of the same video would repeat. */
const OPEN = ["PENDING", "CALLED", "PLAYING", "NEEDS_REPLACEMENT"] as const;

export interface ResolvedVideo {
  videoId: string;
  versionId: string | null;
  title: string | null;
  channel: string | null;
  thumbnailUrl: string;
}

/**
 * The video behind a reservation, with the details copied onto it. The id is re-validated here (the client is not
 * trusted) and a video YouTube already said is invalid or gone is refused from the cache.
 */
export async function resolveVideo(tx: Tx, source: Pick<VideoSource, "videoId" | "versionId">): Promise<ResolvedVideo> {
  if (source.versionId) {
    const [row] = await tx
      .select({ videoId: karaokeVersions.videoId, label: karaokeVersions.label, channel: karaokeVersions.channel, songTitle: songs.title, artist: songs.artist })
      .from(karaokeVersions)
      .leftJoin(songs, eq(songs.id, karaokeVersions.songId))
      .where(and(eq(karaokeVersions.id, source.versionId), eq(karaokeVersions.status, "PUBLISHED")));
    if (!row) throw new AppError(404, "VERSION_NOT_FOUND", "That version isn’t in the songbook anymore.");
    return { videoId: row.videoId, versionId: source.versionId, title: row.songTitle ?? row.label, channel: row.artist ?? row.channel, thumbnailUrl: thumbnailUrl(row.videoId) };
  }
  const videoId = source.videoId ?? "";
  if (!isVideoId(videoId)) throw new AppError(422, "INVALID_VIDEO", "That doesn’t look like a YouTube video.");
  const [cached] = await tx.select().from(videoMetadataCache).where(eq(videoMetadataCache.videoId, videoId));
  if (cached?.oembedStatus === "invalid" || cached?.oembedStatus === "gone") {
    throw new AppError(422, "VIDEO_BLOCKED", "That video looks private or removed. Try another link.");
  }
  return { videoId, versionId: null, title: cached?.title ?? null, channel: cached?.channel ?? null, thumbnailUrl: thumbnailUrl(videoId) };
}

export interface DuplicateOf {
  id: string;
  title: string | null;
  performerId: string;
  performerName: string;
  status: string;
}

export async function findDuplicate(tx: Pick<Db, "select">, roomId: string, videoId: string, exceptId?: string): Promise<DuplicateOf | null> {
  const [row] = await tx
    .select({ id: reservations.id, title: reservations.title, performerId: reservations.performerId, performerName: participants.displayName, status: reservations.status })
    .from(reservations)
    .innerJoin(participants, eq(participants.id, reservations.performerId))
    .where(and(eq(reservations.roomId, roomId), eq(reservations.videoId, videoId), inArray(reservations.status, OPEN), exceptId ? ne(reservations.id, exceptId) : undefined))
    .orderBy(reservations.createdSeq)
    .limit(1);
  return row ?? null;
}

export async function assertNoDuplicate(tx: Tx, roomId: string, video: ResolvedVideo, allow: boolean | undefined, exceptId?: string): Promise<void> {
  if (allow) return;
  const existing = await findDuplicate(tx, roomId, video.videoId, exceptId);
  if (existing) throw new AppError(409, "DUPLICATE", "Someone already reserved this video.", { existing });
}
