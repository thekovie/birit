import { expect, test, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
const { hub } = await import("@/server/realtime/hub");

test("a stage stream closing keeps the phones' presence", async () => {
  const h = hub();
  // Skip Postgres LISTEN; presence bookkeeping is all in memory.
  (h as unknown as { ensureListening: () => Promise<void> }).ensureListening = () => Promise.resolve();
  const sub = { onChange: () => {}, onPresence: () => {} };
  const room = "room-presence";
  const stageRelease = await h.subscribe(room, "stage", "1.1.1.1", sub, true);
  const phoneRelease = await h.subscribe(room, "phone-a", "1.1.1.1", sub);
  expect(h.connectedIn(room)).toEqual(["phone-a"]);
  stageRelease!();
  expect(h.connectedIn(room)).toEqual(["phone-a"]);
  phoneRelease!();
  expect(h.connectedIn(room)).toEqual([]);
});
