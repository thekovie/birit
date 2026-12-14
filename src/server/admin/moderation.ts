import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "@/server/db/client";
import { catalogContributions, karaokeVersions, videoMetadataCache } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { isUuid } from "@/server/auth/actor";
import { findOrCreateSong } from "@/server/catalog/songs";
import { cleanText } from "@/server/reservations/schema";

const needSong = "Add a title and an artist.";
export const approveSchema = z.object({
  title: cleanText(200).pipe(z.string().min(1, needSong)),
  artist: cleanText(200).pipe(z.string().min(1, needSong)),
  label: cleanText(100).optional(),
  makeDefault: z.boolean().optional(),
});
export type ApproveInput = z.infer<typeof approveSchema>;

const alreadyHandled = () => new AppError(409, "ALREADY_REVIEWED", "Someone already handled this one.");
const gone = () => new AppError(404, "NOT_FOUND", "That suggestion no longer exists.");
const checkId = (id: string) => {
  if (!isUuid(id)) throw new AppError(404, "NOT_FOUND", "That doesn’t exist.");
};

/** Locks a PENDING contribution, or says why it can't be reviewed. */
async function lockPending(tx: Tx, id: string) {
  checkId(id);
  const [row] = await tx.select().from(catalogContributions).where(eq(catalogContributions.id, id)).for("update");
  if (!row) throw gone();
  if (row.status !== "PENDING") throw alreadyHandled();
  return row;
}

const review = (status: "APPROVED" | "REJECTED", id: string) =>
  (tx: Tx) => tx.update(catalogContributions).set({ status, reviewedAt: sql`now()` }).where(eq(catalogContributions.id, id));

/** Publishes the suggested video under the song the admin names (found case-insensitively, or created). */
export function approveContribution(db: Db, id: string, input: ApproveInput): Promise<{ created: boolean }> {
  return db.transaction(async (tx) => {
    const row = await lockPending(tx, id);
    const [known] = await tx.select({ id: karaokeVersions.id }).from(karaokeVersions).where(eq(karaokeVersions.videoId, row.videoId));
    if (known) {
      await review("APPROVED", id)(tx);
      return { created: false };
    }
    const songId = await findOrCreateSong(tx, input.title, input.artist);
    const [published] = await tx
      .select({ id: karaokeVersions.id })
      .from(karaokeVersions)
      .where(and(eq(karaokeVersions.songId, songId), eq(karaokeVersions.isDefault, true), eq(karaokeVersions.status, "PUBLISHED")));
    const isDefault = Boolean(input.makeDefault) || !published;
    if (isDefault) await tx.update(karaokeVersions).set({ isDefault: false }).where(and(eq(karaokeVersions.songId, songId), eq(karaokeVersions.isDefault, true)));
    const [meta] = await tx.select({ channel: videoMetadataCache.channel }).from(videoMetadataCache).where(eq(videoMetadataCache.videoId, row.videoId));
    await tx.insert(karaokeVersions).values({ songId, videoId: row.videoId, label: input.label || "Karaoke", channel: meta?.channel ?? null, isDefault, status: "PUBLISHED", source: "community" });
    await review("APPROVED", id)(tx);
    return { created: true };
  });
}

export function rejectContribution(db: Db, id: string): Promise<void> {
  return db.transaction(async (tx) => {
    await lockPending(tx, id);
    await review("REJECTED", id)(tx);
  });
}

/** A hidden video goes back on the songbook; its failure history starts over. */
export async function restoreVersion(db: Db, id: string): Promise<void> {
  checkId(id);
  const restored = await db
    .update(karaokeVersions)
    .set({ status: "PUBLISHED", failureCount: 0, lastFailureRooms: [] })
    .where(and(eq(karaokeVersions.id, id), eq(karaokeVersions.status, "UNAVAILABLE")))
    .returning({ id: karaokeVersions.id });
  if (restored.length === 0) {
    const [exists] = await db.select({ id: karaokeVersions.id }).from(karaokeVersions).where(eq(karaokeVersions.id, id));
    throw exists ? new AppError(409, "NOT_UNAVAILABLE", "That video isn’t hidden anymore.") : new AppError(404, "NOT_FOUND", "That video no longer exists.");
  }
}
