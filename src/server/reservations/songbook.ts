import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { thumbnailUrl } from "@/lib/youtube";
import type { Db } from "@/server/db/client";
import { karaokeVersions, reservations, songs } from "@/server/db/schema";

const LIMIT = 20;
const MIN_SIMILARITY = 0.2;
const RESERVED_TONIGHT = 10;

export interface SongbookVersion {
  id: string;
  videoId: string;
  label: string;
  channel: string | null;
  isDefault: boolean;
  thumbnailUrl: string;
}
export interface SongbookSong {
  id: string;
  title: string;
  artist: string;
  categories: string[];
  versions: SongbookVersion[];
}
export interface ReservedTonight {
  videoId: string;
  title: string | null;
  channel: string | null;
  thumbnailUrl: string;
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** Songs with at least one PUBLISHED version. Search is fuzzy (pg_trgm) over title, artist and aliases, plus a prefix match. */
export async function searchSongbook(db: Db, query: string, category: string): Promise<SongbookSong[]> {
  const q = query.trim().toLowerCase();
  const prefix = `${escapeLike(q)}%`;
  // Qualified by hand: drizzle renders ${songs.id} unqualified inside a raw subquery.
  const published = sql`EXISTS (SELECT 1 FROM karaoke_versions v WHERE v.song_id = "songs"."id" AND v.status = 'PUBLISHED')`;
  const aliasScore = sql`COALESCE((SELECT max(similarity(a.alias, ${q})) FROM song_aliases a WHERE a.song_id = "songs"."id"), 0)`;
  const aliasPrefix = sql`EXISTS (SELECT 1 FROM song_aliases a WHERE a.song_id = "songs"."id" AND a.alias ILIKE ${prefix})`;
  const score = sql`GREATEST(similarity(${songs.title}, ${q}), similarity(${songs.artist}, ${q}), ${aliasScore})`;
  const prefixed = sql`(${songs.title} ILIKE ${prefix} OR ${songs.artist} ILIKE ${prefix} OR ${aliasPrefix})`;
  const match = q ? sql`(${score} > ${MIN_SIMILARITY} OR ${prefixed})` : undefined;
  const inCategory = category ? sql`${category} = ANY(${songs.categories})` : undefined;

  const found = await db
    .select({ id: songs.id, title: songs.title, artist: songs.artist, categories: songs.categories })
    .from(songs)
    .where(and(published, match, inCategory))
    .orderBy(...(q ? [sql`(CASE WHEN ${prefixed} THEN 0 ELSE 1 END)`, desc(score)] : []), sql`${songs.popularRank} ASC NULLS LAST`, songs.title)
    .limit(LIMIT);
  if (found.length === 0) return [];

  const versions = await db
    .select({ songId: karaokeVersions.songId, id: karaokeVersions.id, videoId: karaokeVersions.videoId, label: karaokeVersions.label, channel: karaokeVersions.channel, isDefault: karaokeVersions.isDefault })
    .from(karaokeVersions)
    .where(and(eq(karaokeVersions.status, "PUBLISHED"), inArray(karaokeVersions.songId, found.map((s) => s.id))))
    .orderBy(desc(karaokeVersions.isDefault), karaokeVersions.label);
  return found.map((song) => ({
    ...song,
    versions: versions
      .filter((v) => v.songId === song.id)
      .map((v) => ({ id: v.id, videoId: v.videoId, label: v.label, channel: v.channel, isDefault: v.isDefault, thumbnailUrl: thumbnailUrl(v.videoId) })),
  }));
}

/** The last distinct videos reserved in this room, newest first, whatever became of them. */
export async function reservedTonight(db: Db, roomId: string): Promise<ReservedTonight[]> {
  const rows = await db
    .select({ videoId: reservations.videoId, title: reservations.title, channel: reservations.channel })
    .from(reservations)
    .where(eq(reservations.roomId, roomId))
    .groupBy(reservations.videoId, reservations.title, reservations.channel)
    .orderBy(sql`max(${reservations.createdSeq}) DESC`)
    .limit(RESERVED_TONIGHT * 2);
  const seen = new Set<string>();
  return rows
    .filter((r) => !seen.has(r.videoId) && seen.add(r.videoId))
    .slice(0, RESERVED_TONIGHT)
    .map((r) => ({ videoId: r.videoId, title: r.title, channel: r.channel, thumbnailUrl: thumbnailUrl(r.videoId) }));
}
