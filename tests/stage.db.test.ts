import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as pairingRoute } from "@/app/api/rooms/[id]/stage/pairing/route";
import { POST as pairRoute } from "@/app/api/stage/pair/route";
import { GET as stageSnapshotRoute } from "@/app/api/rooms/[id]/stage/snapshot/route";
import { participants, roomEvents, stagePairings } from "@/server/db/schema";
import { hub, MAX_STREAMS_PER_ADDRESS } from "@/server/realtime/hub";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";
import { guestJoins, newParty, pairStage, snap } from "./helpers/party";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
beforeEach(() => resetDb());

const newCode = async (host: Browser, roomId: string) => (await host.call<{ code: string }>(pairingRoute, { params: { id: roomId } })).data.code;
const noop = { onChange: () => {}, onPresence: () => {} };

describe("stage pairing", () => {
  it("pairs with a good code, stores only its hash, and refuses the same code twice", async () => {
    const p = await newParty();
    const code = await newCode(p.host, p.roomId);
    expect(code).toMatch(/^\d{6}$/);
    const rows = await db().select().from(stagePairings);
    expect(rows).toHaveLength(1);
    expect(rows[0].codeHash).not.toContain(code);
    const tv = new Browser();
    const res = await tv.call<{ roomId: string }>(pairRoute, { body: { code } });
    expect([res.status, res.data.roomId]).toEqual([200, p.roomId]);
    expect(tv.stageCookieFor(p.roomId)).toBeTruthy();
    expect(tv.cookieFor(p.roomId)).toBeUndefined();
    const again = await new Browser().call(pairRoute, { body: { code } });
    expect([again.status, again.error?.code]).toEqual([422, "PAIRING_CODE_INVALID"]);
  });

  it("refuses wrong, malformed and expired codes with the same message", async () => {
    const p = await newParty();
    const code = await newCode(p.host, p.roomId);
    const wrong = code === "000000" ? "111111" : "000000";
    await db().update(stagePairings).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(stagePairings.roomId, p.roomId));
    const [a, b, c] = await Promise.all([wrong, code, "12"].map((x) => new Browser().call(pairRoute, { body: { code: x } })));
    expect([a.status, b.status, c.status]).toEqual([422, 422, 422]);
    expect(a.error?.message).toBe(b.error?.message);
  });

  it("keeps one live code per room: a new code replaces the old", async () => {
    const p = await newParty();
    const first = await newCode(p.host, p.roomId);
    const second = await newCode(p.host, p.roomId);
    expect(await db().select().from(stagePairings)).toHaveLength(1);
    if (first !== second) expect((await new Browser().call(pairRoute, { body: { code: first } })).status).toBe(422);
    expect((await new Browser().call(pairRoute, { body: { code: second } })).status).toBe(200);
  });

  it("only the host can create a code", async () => {
    const p = await newParty();
    const guest = (await guestJoins(p.roomId, p.code)).guest;
    expect((await guest.call(pairingRoute, { params: { id: p.roomId } })).status).toBe(403);
  });

  it("rate-limits tries by address", async () => {
    const tv = new Browser();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await tv.call(pairRoute, { body: { code: "123456" } })).status);
    expect(statuses.slice(0, 10).every((s) => s === 422)).toBe(true);
    expect(statuses[11]).toBe(429);
  });

  it("a stage opened in the host's browser leaves the host's cookie alone", async () => {
    const p = await newParty();
    const before = p.host.cookieFor(p.roomId);
    await pairStage(p.host, p.roomId, { stage: p.host, start: true });
    expect(p.host.cookieFor(p.roomId)).toBe(before);
    expect(p.host.stageCookieFor(p.roomId)).toBeTruthy();
    expect((await snap(p.host, p.roomId)).data.me.role).toBe("HOST");
    expect((await p.host.call(stageSnapshotRoute, { method: "GET", params: { id: p.roomId }, key: null })).status).toBe(200);
  });

  it("a newer stage replaces the old: removed, revoked, and announced in the same commit", async () => {
    const p = await newParty();
    const old = (await pairStage(p.host, p.roomId, { start: true })).stage;
    const oldId = (await db().select().from(participants).where(eq(participants.role, "STAGE")))[0].id;
    const fresh = (await pairStage(p.host, p.roomId)).stage;
    const get = (b: Browser) => b.call(stageSnapshotRoute, { method: "GET", params: { id: p.roomId }, key: null });
    expect([(await get(old)).status, (await get(old)).error?.code]).toEqual([403, "REMOVED"]);
    expect((await get(fresh)).status).toBe(200);
    const events = await db().select().from(roomEvents).where(eq(roomEvents.roomId, p.roomId));
    expect(events.some((e) => e.eventType === "participant.removed" && (e.payload as { participantId: string }).participantId === oldId)).toBe(true);
    expect(events.at(-1)?.eventType).toBe("stage.paired");
    // Paired but not started: the host sees "paired", and the old lease is gone.
    expect((await snap(p.host, p.roomId)).data.playback?.stage).toBe("paired");
  });

  it("never lists the stage as a person or as present", async () => {
    const p = await newParty();
    await pairStage(p.host, p.roomId, { start: true });
    const s = (await snap(p.host, p.roomId)).data;
    expect(s.participants.map((x) => x.role)).toEqual(["HOST"]);
    const stageId = (await db().select().from(participants).where(eq(participants.role, "STAGE")))[0].id;
    const release = await hub().subscribe(p.roomId, stageId, "1.1.1.1", noop, true);
    expect(release).toBeTruthy();
    expect(hub().connectedIn(p.roomId)).not.toContain(stageId);
    release?.();
  });

  it("exempts the stage from the per-address stream cap", async () => {
    const p = await newParty();
    const releases: (() => void)[] = [];
    for (let i = 0; i < MAX_STREAMS_PER_ADDRESS; i++) releases.push((await hub().subscribe(p.roomId, `guest-${i}-${p.roomId}`, "9.9.9.9", noop))!);
    expect(await hub().subscribe(p.roomId, `one-more-${p.roomId}`, "9.9.9.9", noop)).toBeNull();
    const stage = await hub().subscribe(p.roomId, `stage-${p.roomId}`, "9.9.9.9", noop, true);
    expect(stage).toBeTruthy();
    for (const r of [...releases, stage!]) r();
  });
});

describe("stage credential stays on stage routes", () => {
  it("refuses a stage token presented under the phone cookie name", async () => {
    const p = await newParty();
    const { stage } = await pairStage(p.host, p.roomId);
    const forged = new Browser();
    forged.jar.set(`birit_r_${p.roomId}`, stage.stageCookieFor(p.roomId)!);
    expect((await snap(forged, p.roomId)).status).toBe(404);
  });
});
