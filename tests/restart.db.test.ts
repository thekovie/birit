import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as reserveRoute } from "@/app/api/rooms/[id]/reservations/route";
import { openDb } from "@/server/db/client";
import { getSnapshot } from "@/server/rooms/snapshot";
import { resolveActor } from "@/server/auth/actor";
import { resetDb, TEST_DATABASE_URL } from "./helpers/db";
import { guestJoins, newParty, pairStage, snap } from "./helpers/party";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

beforeEach(async () => {
  await resetDb();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "Tadhana (Karaoke)", author_name: "KaraokeChannel" }), { status: 200 })));
});

describe("backend restart", () => {
  it("serves the same queue and playback from a brand-new connection pool (all state is in Postgres)", async () => {
    const p = await newParty();
    const { guest } = await guestJoins(p.roomId, p.code, "Miguel");
    await pairStage(p.host, p.roomId, { start: true });
    for (const n of [1, 2]) await guest.call(reserveRoute, { params: { id: p.roomId }, body: { videoId: `vid${String(n).padStart(8, "0")}` } });
    const playing = (await snap(p.host, p.roomId)).data;

    // A restarted server has only a new pool: read through one and compare.
    const fresh = openDb(TEST_DATABASE_URL, 1);
    try {
      const token = p.host.cookieFor(p.roomId);
      const actor = await resolveActor(fresh, p.roomId, token, "phone");
      expect(playing.playback?.state).toBe("CALLED");
      const after = await getSnapshot(fresh, actor!);
      expect(after.queue).toEqual(playing.queue);
      expect(after.playback).toEqual(playing.playback);
      expect(after.me).toEqual(playing.me);
    } finally {
      await fresh.$client.end();
    }
  });
});
