import { and, eq } from "drizzle-orm";
import seedFile from "../../../catalog/seed.json";
import type { Db } from "@/server/db/client";
import { karaokeVersions, songAliases, songs } from "@/server/db/schema";
import { log } from "@/lib/logger";
import { findOrCreateSong } from "./songs";
import { seedSchema, type Seed } from "./seed-schema";

export interface ImportResult {
  versionsAdded: number;
  versionsUpdated: number;
  versionsSkipped: number;
}

/**
 * Adds and refreshes the bundled catalog. Safe to run on every start: seed rows are refreshed (label, channel, song),
 * never their status or failure counts; community rows are left alone; nothing is ever deleted.
 */
export async function importCatalog(db: Db, seed: unknown = seedFile): Promise<ImportResult> {
  const entries: Seed = seedSchema.parse(seed);
  const result: ImportResult = { versionsAdded: 0, versionsUpdated: 0, versionsSkipped: 0 };
  await db.transaction(async (tx) => {
    for (const entry of entries) {
      const songId = await findOrCreateSong(tx, entry.title, entry.artist);
      await tx.update(songs).set({ categories: entry.categories, popularRank: entry.popularRank ?? null }).where(eq(songs.id, songId));
      if (entry.aliases.length > 0) await tx.insert(songAliases).values(entry.aliases.map((alias) => ({ songId, alias }))).onConflictDoNothing();

      for (const version of entry.versions) {
        const [existing] = await tx.select().from(karaokeVersions).where(eq(karaokeVersions.videoId, version.videoId));
        const channel = version.channel ?? null;
        if (!existing) {
          const [hasDefault] = await tx.select({ id: karaokeVersions.id }).from(karaokeVersions).where(and(eq(karaokeVersions.songId, songId), eq(karaokeVersions.isDefault, true)));
          await tx.insert(karaokeVersions).values({ songId, videoId: version.videoId, label: version.label, channel, isDefault: version.isDefault && !hasDefault, status: "PUBLISHED", source: "seed" });
          result.versionsAdded += 1;
        } else if (existing.source !== "seed") {
          log.info("catalog import skipped a community version", { videoId: version.videoId });
          result.versionsSkipped += 1;
        } else if (existing.songId !== songId || existing.label !== version.label || existing.channel !== channel) {
          const [targetDefault] =
            existing.isDefault && existing.songId !== songId
              ? await tx.select({ id: karaokeVersions.id }).from(karaokeVersions).where(and(eq(karaokeVersions.songId, songId), eq(karaokeVersions.isDefault, true)))
              : [];
          // Moving a default onto a song that already has one would hit karaoke_versions_default_uq and abort the whole import.
          await tx.update(karaokeVersions).set({ songId, label: version.label, channel, ...(targetDefault ? { isDefault: false } : {}) }).where(eq(karaokeVersions.id, existing.id));
          result.versionsUpdated += 1;
        }
      }
    }
  });
  return result;
}
