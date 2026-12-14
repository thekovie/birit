import { sql } from "drizzle-orm";
import type { Tx } from "@/server/db/client";

/**
 * The song with this title and artist (compared case-insensitively), created if missing. Raw SQL because Drizzle
 * can't target the expression index; the no-op DO UPDATE is what makes RETURNING give back the existing id.
 */
export async function findOrCreateSong(tx: Tx, title: string, artist: string): Promise<string> {
  const rows = await tx.execute<{ id: string }>(
    sql`INSERT INTO songs (title, artist) VALUES (${title}, ${artist}) ON CONFLICT ((lower(title)), (lower(artist))) DO UPDATE SET title = songs.title RETURNING id`,
  );
  return rows[0].id;
}
