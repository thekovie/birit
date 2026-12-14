import { getEnv } from "./env";
import { log } from "./lib/logger";
import { importCatalog } from "./server/catalog/import";
import { getDb, migrateDb } from "./server/db/client";
import { adminSessions } from "./server/db/schema";
import { CLEANUP_INTERVAL_MS, deleteExpiredRooms } from "./server/maintenance/cleanup";
import { hub } from "./server/realtime/hub";
import { inFlight, isDraining, startDraining } from "./server/shutdown";
import { SWEEP_INTERVAL_MS, sweepSafely } from "./server/playback/sweeper";

// Fail fast: a bad setting or an unreachable database stops the process with a clear message (exit 1, so the
// container restarts and the log says why) instead of leaving a server that errors on every page.
try {
  getEnv();
  await migrateDb(getDb());
  // Rotating ADMIN_TOKEN means a restart; ending every admin session here keeps an old token's sessions from outliving it.
  await getDb().delete(adminSessions);
  log.info("birit started", { migrations: "applied" });
} catch (error) {
  log.error("birit could not start", { error });
  process.exit(1);
}

// A failed import must never keep the app down: the songbook just stays as it was.
if (getEnv().CATALOG_IMPORT === "on") {
  try {
    log.info("catalog imported", { ...(await importCatalog(getDb())) });
  } catch (error) {
    log.error("catalog import failed", { error });
  }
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
const timers = [setInterval(() => void cleanup(), CLEANUP_INTERVAL_MS), setInterval(() => void sweepSafely(getDb()), SWEEP_INTERVAL_MS)];
for (const timer of timers) timer.unref();

const DRAIN_WAIT_MS = 5000;

// NEXT_MANUAL_SIG_HANDLE=1 stops Next from exiting on the signal itself, so this owns the exit.
async function shutdown(signal: string): Promise<void> {
  if (isDraining()) return;
  startDraining();
  log.info("shutting down", { signal });
  for (const timer of timers) clearInterval(timer);
  hub().closeAll();
  const deadline = Date.now() + DRAIN_WAIT_MS;
  while ((hub().stats().streams > 0 || inFlight() > 0) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  try {
    await getDb().$client.end({ timeout: 1 });
  } catch (error) {
    log.warn("database close failed", { error });
  }
  process.exit(0);
}

for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => void shutdown(signal));
