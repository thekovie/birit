import { sql } from "drizzle-orm";
import { openDb, type Db } from "@/server/db/client";

/** The integration database: created and migrated once by tests/global-setup.ts. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://birit@localhost:5434/birit_test";

let shared: Db | undefined;
export function testDb(): Db {
  return (shared ??= openDb(TEST_DATABASE_URL, 5));
}

/** Room tables hang off rooms with ON DELETE CASCADE; the catalog and metadata tables belong to no room. */
export async function resetDb(db: Db = testDb()): Promise<void> {
  await db.execute(sql`TRUNCATE rooms, songs, karaoke_versions, video_metadata_cache, catalog_contributions, admin_sessions CASCADE`);
}
