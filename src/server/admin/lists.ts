import { asc, count, eq, sql } from "drizzle-orm";
import { thumbnailUrl } from "@/lib/youtube";
import type { Db } from "@/server/db/client";
import { catalogContributions, karaokeVersions, songs, videoMetadataCache } from "@/server/db/schema";

const PENDING_CAP = 50;

export interface PendingItem {
  id: string;
  videoId: string;
  thumbnailUrl: string;
  title: string | null;
  channel: string | null;
  suggestedTitle: string | null;
  suggestedArtist: string | null;
  suggestedVersion: string | null;
  createdAt: string;
}
export interface HiddenItem {
  id: string;
  videoId: string;
  thumbnailUrl: string;
  label: string;
  songTitle: string | null;
  artist: string | null;
  failedRooms: number;
}

/** Oldest first, capped; `total` is the full count. Titles come from the metadata cache only: no network here. */
export async function pendingContributions(db: Db): Promise<{ total: number; items: PendingItem[] }> {
  const pending = eq(catalogContributions.status, "PENDING");
  const [{ total }] = await db.select({ total: count() }).from(catalogContributions).where(pending);
  const rows = await db
    .select({
      id: catalogContributions.id,
      videoId: catalogContributions.videoId,
      title: videoMetadataCache.title,
      channel: videoMetadataCache.channel,
      suggestedTitle: catalogContributions.suggestedTitle,
      suggestedArtist: catalogContributions.suggestedArtist,
      suggestedVersion: catalogContributions.suggestedVersion,
      createdAt: catalogContributions.createdAt,
    })
    .from(catalogContributions)
    .leftJoin(videoMetadataCache, eq(videoMetadataCache.videoId, catalogContributions.videoId))
    .where(pending)
    .orderBy(asc(catalogContributions.createdAt))
    .limit(PENDING_CAP);
  return { total, items: rows.map((r) => ({ ...r, thumbnailUrl: thumbnailUrl(r.videoId), createdAt: r.createdAt.toISOString().slice(0, 10) })) };
}

/** Versions flagged unavailable, by song title (a version with no song sorts by its label). */
export async function hiddenVersions(db: Db): Promise<HiddenItem[]> {
  const rows = await db
    .select({
      id: karaokeVersions.id,
      videoId: karaokeVersions.videoId,
      label: karaokeVersions.label,
      songTitle: songs.title,
      artist: songs.artist,
      failedRooms: sql<number>`jsonb_array_length(${karaokeVersions.lastFailureRooms})`,
    })
    .from(karaokeVersions)
    .leftJoin(songs, eq(songs.id, karaokeVersions.songId))
    .where(eq(karaokeVersions.status, "UNAVAILABLE"))
    .orderBy(sql`lower(coalesce(${songs.title}, ${karaokeVersions.label}))`);
  return rows.map((r) => ({ ...r, thumbnailUrl: thumbnailUrl(r.videoId) }));
}
