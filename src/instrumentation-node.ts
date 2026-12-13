import { getEnv } from "./env";
import { log } from "./lib/logger";
import { getDb, migrateDb } from "./server/db/client";
import { CLEANUP_INTERVAL_MS, deleteExpiredRooms } from "./server/maintenance/cleanup";
import { SWEEP_INTERVAL_MS, sweepSafely } from "./server/playback/sweeper";

// Fail fast: a bad setting or an unreachable database stops the process with a clear message (exit 1, so the
// container restarts and the log says why) instead of leaving a server that errors on every page.
try {
  getEnv();
  await migrateDb(getDb());
  log.info("birit started", { migrations: "applied" });
} catch (error) {
  log.error("birit could not start", { error });
  process.exit(1);
}

async function cleanup(): Promise<void> {
  try {
    const removed = await deleteExpiredRooms(getDb());
    if (removed > 0) log.info("deleted expired rooms", { removed });
  } catch (error) {
    log.warn("room cleanup failed", { error });
  }
}

void cleanup();
setInterval(() => void cleanup(), CLEANUP_INTERVAL_MS).unref();
setInterval(() => void sweepSafely(getDb()), SWEEP_INTERVAL_MS).unref();
