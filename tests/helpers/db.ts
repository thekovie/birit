import { sql } from "drizzle-orm";
import { openDb, type Db } from "@/server/db/client";

/** The integration database: created and migrated once by tests/global-setup.ts. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://birit@localhost:5434/birit_test";

let shared: Db | undefined;
export function testDb(): Db {
  return (shared ??= openDb(TEST_DATABASE_URL, 5));
}

/** Every table hangs off rooms with ON DELETE CASCADE, so truncating rooms empties the database. */
export async function resetDb(db: Db = testDb()): Promise<void> {
  await db.execute(sql`TRUNCATE rooms CASCADE`);
}
