// Golden contract for YouTube playback slice 1; table of expectations and spec sources: docs/contracts/yt-slice-1-playback.md.
// Frozen suite: timeout 300 pnpm vitest run tests/contract-yt-slice-1.db.test.ts (exit 124 = FAIL, never retry longer).
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as reserveRoute } from "@/app/api/rooms/[id]/reservations/route";
import { POST as skipRoute } from "@/app/api/rooms/[id]/playback/skip/route";
import { POST as restartRoute } from "@/app/api/rooms/[id]/playback/restart/route";
import { POST as pauseRoute } from "@/app/api/rooms/[id]/playback/pause/route";
import { POST as resumeRoute } from "@/app/api/rooms/[id]/playback/resume/route";
import { POST as seekRoute } from "@/app/api/rooms/[id]/playback/seek/route";
import { POST as volumeRoute } from "@/app/api/rooms/[id]/playback/volume/route";
import { POST as muteRoute } from "@/app/api/rooms/[id]/playback/mute/route";
import { POST as unmuteRoute } from "@/app/api/rooms/[id]/playback/unmute/route";
import { POST as stageCommandRoute } from "@/app/api/rooms/[id]/stage/command/route";
import { POST as reportRoute } from "@/app/api/rooms/[id]/stage/report/route";
import { POST as ackRoute } from "@/app/api/rooms/[id]/stage/ack/route";
import { POST as positionRoute } from "@/app/api/rooms/[id]/stage/position/route";
import { POST as startRoute } from "@/app/api/rooms/[id]/stage/start/route";
import { GET as stageSnapshotRoute } from "@/app/api/rooms/[id]/stage/snapshot/route";
import { karaokeVersions, playback, reservations, roomEvents, rooms, songs } from "@/server/db/schema";
import { log } from "@/lib/logger";
import type { StageSnapshot } from "@/lib/snapshot";
import { state as cookieState } from "./helpers/headers-mock";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";
import { guestJoins, newParty, pairStage, snap } from "./helpers/party";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
const vid = (n: number) => `vid${String(n).padStart(8, "0")}`;
const NIL = "00000000-0000-4000-8000-000000000000";
type Handler = Parameters<Browser["call"]>[0];

beforeEach(async () => {
  await resetDb();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "Song", author_name: "Channel" }), { status: 200 })));
});

/** A room with a host, guests Miguel and Kovie, a started stage and `songs` reservations; the first is CALLED. */
async function party(opts: { songs?: number; start?: boolean; approval?: boolean } = {}) {
  const { songs: n = 3, start = true, approval } = opts;
  const p = await newParty(new Browser());
  const miguel = (await guestJoins(p.roomId, p.code, "Miguel")).guest;
  const kovie = (await guestJoins(p.roomId, p.code, "Kovie")).guest;
  const { stage } = await pairStage(p.host, p.roomId, { start });
  const id = { id: p.roomId };
  const ids: string[] = [];
  for (let i = 1; i <= n; i++) ids.push((await (i % 2 ? miguel : kovie).call<{ id: string }>(reserveRoute, { params: id, body: { videoId: vid(i) } })).data.id);
  if (approval) await db().update(rooms).set({ settings: sql`${rooms.settings} || ${JSON.stringify({ guestApproval: true })}::jsonb` }).where(eq(rooms.id, p.roomId));
  const hostSnap = async () => (await snap(p.host, p.roomId)).data;
  const pb = async () => (await hostSnap()).playback!;
  const row = async () => (await db().select().from(playback).where(eq(playback.roomId, p.roomId)))[0];
  const rowJson = async () => JSON.stringify({ ...(await row()), updatedAt: null });
  const res = async (rid: string) => (await db().select().from(reservations).where(eq(reservations.id, rid)))[0];
  const events = async () => (await db().select().from(roomEvents).where(eq(roomEvents.roomId, p.roomId)).orderBy(roomEvents.revision)).map((e) => `${e.eventType}${e.eventType === "playback.command" ? `:${(e.payload as { kind: string }).kind}` : ""}`);
  const revision = async () => (await db().select().from(rooms).where(eq(rooms.id, p.roomId)))[0].revision;
  const report = (body: Record<string, unknown>, who = stage) => who.call<{ applied: boolean; stale?: boolean }>(reportRoute, { params: id, body });
  const ack = async (who = stage) => (await who.call<{ acked: boolean }>(ackRoute, { params: id, body: { commandId: (await pb()).commandId! } })).data.acked;
  const cmd = (route: Handler, body: Record<string, unknown>, who = p.host, key?: string) => who.call<{ applied: boolean }>(route, { params: id, body, key });
  const hc = (route: Handler, rid: string, extra: Record<string, unknown> = {}, key?: string) => cmd(route, { reservationId: rid, ...extra }, p.host, key);
  const stageCmd = (kind: string, rid: string, who = stage) => who.call<{ applied: boolean }>(stageCommandRoute, { params: id, body: { kind, reservationId: rid } });
  /** Walks the current song to PLAYING the way the stage does; returns its runNo. */
  const play = async (durationS: number | null = 200, positionS = 0) => {
    const now = await pb();
    await report({ kind: "loading", runNo: now.runNo });
    await report({ kind: "playing", runNo: now.runNo, positionS, ...(durationS === null ? {} : { durationS }) });
    return now.runNo;
  };
  const queueIds = async () => (await hostSnap()).queue.map((q) => q.id);
  const backdate = (ms: number) => db().update(playback).set({ commandAt: new Date(Date.now() - ms) }).where(eq(playback.roomId, p.roomId));
  /** Raw request body, for what `Browser.call` cannot send (bad JSON, no Idempotency-Key, oversize). */
  const raw = async (route: Handler, body: string, headers: Record<string, string> = { "idempotency-key": `raw-${Math.random().toString(36).slice(2)}-key` }) => {
    cookieState.jar = p.host.jar;
    const response = await route(new Request("http://localhost:3000/api/test", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": p.host.ip, ...headers }, body }), { params: Promise.resolve(id) });
    return { status: response.status, json: (await response.json()) as { error?: { code: string } } };
  };
  return { ...p, miguel, kovie, stage, id, ids, hostSnap, pb, row, rowJson, res, events, revision, report, ack, cmd, hc, stageCmd, play, queueIds, backdate, raw };
}
type Party = Awaited<ReturnType<typeof party>>;

/** Nothing changed: playback row, event log and room revision are exactly as before. */
async function untouched(p: Party, run: () => Promise<unknown>) {
  const [row, events, revision] = [await p.rowJson(), await p.events(), await p.revision()];
  await run();
  expect(await p.rowJson()).toBe(row);
  expect(await p.events()).toEqual(events);
  expect(await p.revision()).toBe(revision);
}


const hostRoutes: [string, Handler, (rid: string) => Record<string, unknown>][] = [
  ["playback/restart", restartRoute, (reservationId) => ({ reservationId })],
  ["playback/seek", seekRoute, (reservationId) => ({ reservationId, positionS: 40 })],
  ["playback/volume", volumeRoute, () => ({ level: 30 })],
  ["playback/mute", muteRoute, () => ({})],
  ["playback/unmute", unmuteRoute, () => ({})],
  ["playback/skip", skipRoute, (reservationId) => ({ reservationId })],
  ["playback/pause", pauseRoute, (reservationId) => ({ reservationId })],
  ["playback/resume", resumeRoute, (reservationId) => ({ reservationId })],
];

describe("authorization: playback/* is host-only", () => {
  it.each(hostRoutes)("%s: guest 403, waiting guest 403, stage cookie 404, no cookie 404, another room's host 404; nothing changes", async (name, route, body) => {
    const p = await party({ approval: true });
    const waiting = (await guestJoins(p.roomId, p.code, "Ana")).guest;
    await p.play();
    const rid = (await p.pb()).reservationId!;
    const outsider = await newParty();
    await untouched(p, async () => {
      expect([name, (await p.cmd(route, body(rid), p.kovie)).status]).toEqual([name, 403]);
      expect([name, (await p.cmd(route, body(rid), waiting)).status]).toEqual([name, 403]);
      expect([name, (await p.cmd(route, body(rid), p.stage)).status]).toEqual([name, 404]);
      expect([name, (await p.cmd(route, body(rid), new Browser())).status]).toEqual([name, 404]);
      expect([name, (await p.cmd(route, body(rid), outsider.host)).status]).toEqual([name, 404]);
    });
  });

  it.each([
    ["stage/command", stageCommandRoute, (rid: string) => ({ kind: "pause", reservationId: rid })],
    ["stage/report", reportRoute, () => ({ kind: "loading", runNo: 1 })],
    ["stage/ack", ackRoute, () => ({ commandId: NIL })],
    ["stage/position", positionRoute, () => ({ runNo: 1, positionS: 3 })],
  ] as const)("%s: host, guest, no cookie and another room's stage are all 404; nothing changes", async (name, route, body) => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    const other = await party({ songs: 0 });
    await untouched(p, async () => {
      for (const who of [p.host, p.miguel, new Browser(), other.stage]) expect([name, (await p.cmd(route as Handler, body(rid), who)).status]).toEqual([name, 404]);
    });
  });

  it("GET stage/snapshot: host, guest, no cookie and another room's stage are 404; the stage itself is 200", async () => {
    const p = await party();
    const other = await party({ songs: 0 });
    for (const who of [p.host, p.miguel, new Browser(), other.stage]) expect((await who.call(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).status).toBe(404);
    expect((await p.stage.call(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).status).toBe(200);
  });
});

describe("playback/restart", () => {
  it.each(["PLAYING", "PAUSED"] as const)("restart while %s: applied, state PLAYING, runNo +1, position 0, same reservation, queue and reservation count unchanged", async (from) => {
    const p = await party({ songs: 3 });
    const runNo = await p.play(200, 87);
    const rid = (await p.pb()).reservationId!;
    if (from === "PAUSED") {
      expect((await p.hc(pauseRoute, rid)).data.applied).toBe(true);
      expect(await p.ack()).toBe(true);
      expect((await p.pb()).state).toBe("PAUSED");
    }
    const [order, count, before] = [await p.queueIds(), (await db().select().from(reservations)).length, await p.pb()];
    const res = await p.hc(restartRoute, rid);
    expect([res.status, res.data]).toEqual([200, { applied: true }]);
    const now = await p.pb();
    expect(now).toMatchObject({ state: "PLAYING", reservationId: rid, runNo: runNo + 1, positionS: 0, commandKind: "restart", buffering: false, durationS: 200 });
    expect(now.commandId).not.toBe(before.commandId);
    expect(now.ackedCommandId).not.toBe(now.commandId);
    expect(await p.queueIds()).toEqual(order);
    expect((await db().select().from(reservations)).length).toBe(count);
    expect((await p.res(rid)).status).toBe("PLAYING");
    expect((await p.events()).at(-1)).toBe("playback.command:restart");
    expect((await p.row()).retries).toBe(0);
  });

  it("restart clears buffering", async () => {
    const p = await party();
    await p.play();
    await p.report({ kind: "buffering", runNo: (await p.pb()).runNo });
    expect((await p.pb()).buffering).toBe(true);
    await p.hc(restartRoute, (await p.pb()).reservationId!);
    expect((await p.pb()).buffering).toBe(false);
  });

  it.each(["CALLED", "LOADING"] as const)("restart while %s is a no-op: applied:false, nothing changes", async (st) => {
    const p = await party();
    if (st === "LOADING") await p.report({ kind: "loading", runNo: (await p.pb()).runNo });
    const rid = (await p.pb()).reservationId!;
    expect((await p.pb()).state).toBe(st);
    await untouched(p, async () => expect((await p.hc(restartRoute, rid)).data).toEqual({ applied: false }));
  });

  it("restart for a reservation that is no longer current: applied:false and the current song is untouched", async () => {
    const p = await party({ songs: 3 });
    await p.play();
    const a = (await p.pb()).reservationId!;
    await p.report({ kind: "ended", runNo: (await p.pb()).runNo, positionS: 199 });
    const b = (await p.pb()).reservationId!;
    expect(b).not.toBe(a);
    await p.play();
    const waiting = (await p.queueIds()).find((x) => x !== b)!;
    await untouched(p, async () => {
      expect((await p.hc(restartRoute, a)).data).toEqual({ applied: false });
      expect((await p.hc(restartRoute, waiting)).data).toEqual({ applied: false });
      expect((await p.hc(restartRoute, NIL)).data).toEqual({ applied: false });
    });
    expect([(await p.res(b)).status, (await p.res(a)).status]).toEqual(["PLAYING", "COMPLETED"]);
  });

  it("a second restart while the first is unacknowledged for under 3 s: applied:false; allowed after 3 s or after the ack", async () => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    expect((await p.hc(restartRoute, rid)).data.applied).toBe(true);
    const after = await p.pb();
    await untouched(p, async () => expect((await p.hc(restartRoute, rid)).data).toEqual({ applied: false }));
    await p.backdate(2500);
    expect((await p.hc(restartRoute, rid)).data).toEqual({ applied: false });
    expect((await p.pb()).runNo).toBe(after.runNo);
    await p.backdate(3500);
    expect((await p.hc(restartRoute, rid)).data).toEqual({ applied: true });
    expect((await p.pb()).runNo).toBe(after.runNo + 1);
    expect(await p.ack()).toBe(true);
    expect((await p.hc(restartRoute, rid)).data).toEqual({ applied: true });
    expect((await p.pb()).runNo).toBe(after.runNo + 2);
  });

  it("restart then seek, and seek then restart, inside the hold: the second is applied:false", async () => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    await p.hc(restartRoute, rid);
    expect((await p.hc(seekRoute, rid, { positionS: 50 })).data).toEqual({ applied: false });
    expect((await p.pb()).positionS).toBe(0);
    await p.ack();
    await p.hc(seekRoute, rid, { positionS: 50 });
    expect((await p.hc(restartRoute, rid)).data).toEqual({ applied: false });
    expect((await p.pb()).positionS).toBe(50);
  });

  it("two simultaneous restarts: exactly one applies, runNo goes up once", async () => {
    const p = await party();
    const runNo = await p.play();
    const rid = (await p.pb()).reservationId!;
    const both = await Promise.all([p.hc(restartRoute, rid), p.hc(restartRoute, rid)]);
    expect(both.map((r) => r.data.applied).sort()).toEqual([false, true]);
    expect((await p.pb()).runNo).toBe(runNo + 1);
    expect((await p.events()).filter((e) => e === "playback.command:restart")).toHaveLength(1);
  });

  it("a retry with the same Idempotency-Key replays the first answer and restarts once, even after the ack; the key for another target is 422", async () => {
    const p = await party();
    const runNo = await p.play();
    const rid = (await p.pb()).reservationId!;
    const first = await p.hc(restartRoute, rid, {}, "retry-key-0001");
    await p.ack();
    const again = await p.hc(restartRoute, rid, {}, "retry-key-0001");
    expect([first.data, again.data]).toEqual([{ applied: true }, { applied: true }]);
    expect((await p.pb()).runNo).toBe(runNo + 1);
    expect((await p.events()).filter((e) => e === "playback.command:restart")).toHaveLength(1);
    const other = await p.hc(restartRoute, NIL, {}, "retry-key-0001");
    expect([other.status, other.error?.code]).toEqual([422, "IDEMPOTENCY_KEY_REUSED"]);
  });

  it("a late ended, paused, playing or position from before the restart is ignored and the song is not completed", async () => {
    const p = await party({ songs: 2 });
    const oldRun = await p.play(200, 120);
    const rid = (await p.pb()).reservationId!;
    await p.hc(restartRoute, rid);
    const row = await p.rowJson();
    const ended = await p.report({ kind: "ended", runNo: oldRun, positionS: 199 });
    expect([ended.status, ended.data]).toEqual([200, { applied: false, stale: true }]);
    expect((await p.report({ kind: "paused", runNo: oldRun, positionS: 120 })).data).toEqual({ applied: false, stale: true });
    expect((await p.report({ kind: "playing", runNo: oldRun, positionS: 121 })).data).toEqual({ applied: false, stale: true });
    expect((await p.stage.call(positionRoute, { params: p.id, body: { runNo: oldRun, positionS: 130 } })).data).toEqual({ saved: false });
    expect(await p.rowJson()).toBe(row);
    expect((await p.res(rid)).status).toBe("PLAYING");
    expect((await p.pb()).reservationId).toBe(rid);
    expect((await p.stage.call(positionRoute, { params: p.id, body: { runNo: oldRun + 1, positionS: 4 } })).data).toEqual({ saved: true });
    expect((await p.pb()).positionS).toBe(4);
  });

  it("body validation: missing or non-uuid reservationId 422, no Idempotency-Key 400, bad JSON 400, oversize 413", async () => {
    const p = await party();
    await p.play();
    await untouched(p, async () => {
      expect((await p.cmd(restartRoute, {})).status).toBe(422);
      expect((await p.cmd(restartRoute, { reservationId: "nope" })).status).toBe(422);
      expect((await p.cmd(restartRoute, { reservationId: 7 })).status).toBe(422);
      expect((await p.raw(restartRoute, JSON.stringify({ reservationId: NIL }), {})).json.error?.code).toBe("IDEMPOTENCY_KEY");
      expect((await p.raw(restartRoute, "{not json")).json.error?.code).toBe("BAD_JSON");
      expect((await p.raw(restartRoute, JSON.stringify({ reservationId: NIL, pad: "x".repeat(9000) }))).status).toBe(413);
    });
  });
});

describe("playback/seek", () => {
  it("seek while PLAYING and PAUSED: position set, state and runNo unchanged, kind seek, one playback.command event", async () => {
    const p = await party();
    const runNo = await p.play(200, 10);
    const rid = (await p.pb()).reservationId!;
    const res = await p.hc(seekRoute, rid, { positionS: 120 });
    expect([res.status, res.data]).toEqual([200, { applied: true }]);
    expect(await p.pb()).toMatchObject({ state: "PLAYING", runNo, positionS: 120, commandKind: "seek" });
    expect((await p.events()).at(-1)).toBe("playback.command:seek");
    await p.ack();
    await p.hc(pauseRoute, rid);
    await p.ack();
    expect((await p.hc(seekRoute, rid, { positionS: 30 })).data.applied).toBe(true);
    expect(await p.pb()).toMatchObject({ state: "PAUSED", runNo, positionS: 30, commandKind: "seek" });
  });

  it("clamps to [0, durationS-1]: 100000 -> 199, 200 -> 199, 199.5 -> 199, 0 -> 0, 199 -> 199, 0.5 -> 0.5", async () => {
    const p = await party();
    await p.play(200);
    const rid = (await p.pb()).reservationId!;
    for (const [asked, got] of [[100000, 199], [200, 199], [199.5, 199], [0, 0], [199, 199], [0.5, 0.5]] as const) {
      expect((await p.hc(seekRoute, rid, { positionS: asked })).data.applied).toBe(true);
      expect([asked, (await p.pb()).positionS]).toEqual([asked, got]);
      await p.ack();
    }
  });

  it("unknown duration: applied, position is the requested one", async () => {
    const p = await party();
    await p.play(null);
    expect((await p.pb()).durationS).toBeNull();
    expect((await p.hc(seekRoute, (await p.pb()).reservationId!, { positionS: 77 })).data.applied).toBe(true);
    expect((await p.pb()).positionS).toBe(77);
  });

  it.each(["CALLED", "LOADING"] as const)("seek in %s is a no-op", async (st) => {
    const p = await party();
    if (st === "LOADING") await p.report({ kind: "loading", runNo: (await p.pb()).runNo });
    const rid = (await p.pb()).reservationId!;
    await untouched(p, async () => expect((await p.hc(seekRoute, rid, { positionS: 20 })).data).toEqual({ applied: false }));
  });

  it("seek for a song that is not current, or in an idle room: applied:false, nothing changes", async () => {
    const p = await party({ songs: 1 });
    await p.play();
    const rid = (await p.pb()).reservationId!;
    await p.report({ kind: "ended", runNo: (await p.pb()).runNo, positionS: 199 });
    expect((await p.pb()).state).toBe("IDLE");
    await untouched(p, async () => {
      expect((await p.hc(seekRoute, rid, { positionS: 20 })).data).toEqual({ applied: false });
      expect((await p.hc(seekRoute, NIL, { positionS: 20 })).data).toEqual({ applied: false });
    });
  });

  it("a second seek inside 3 s is applied:false (position keeps the first); allowed after the ack", async () => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    await p.hc(seekRoute, rid, { positionS: 60 });
    await untouched(p, async () => expect((await p.hc(seekRoute, rid, { positionS: 90 })).data).toEqual({ applied: false }));
    expect((await p.pb()).positionS).toBe(60);
    await p.ack();
    expect((await p.hc(seekRoute, rid, { positionS: 90 })).data).toEqual({ applied: true });
    expect((await p.pb()).positionS).toBe(90);
  });

  it.each([[{ positionS: -1 }], [{ positionS: 100001 }], [{ positionS: "30" }], [{ positionS: null }], [{}], [{ reservationId: "x", positionS: 3 }]])("refuses %j with 422 and changes nothing", async (body) => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    await untouched(p, async () => expect((await p.cmd(seekRoute, { reservationId: rid, ...body })).status).toBe(422));
  });

  it("seek ack: the stage acks the command id once; a repeat is acked:false", async () => {
    const p = await party();
    await p.play();
    await p.hc(seekRoute, (await p.pb()).reservationId!, { positionS: 60 });
    const id = (await p.pb()).commandId!;
    expect((await p.stage.call(ackRoute, { params: p.id, body: { commandId: id } })).data).toEqual({ acked: true });
    expect((await p.stage.call(ackRoute, { params: p.id, body: { commandId: id } })).data).toEqual({ acked: false });
    expect((await p.pb()).ackedCommandId).toBe(id);
  });
});

describe("playback/volume", () => {
  it("sets the level in any state, emits playback.volume, issues no command id", async () => {
    const p = await party();
    for (const [level, setup] of [[40, async () => undefined], [55, () => p.play()], [0, async () => undefined], [100, async () => undefined]] as const) {
      await setup();
      const before = await p.pb();
      const res = await p.cmd(volumeRoute, { level });
      expect([res.status, res.data]).toEqual([200, { applied: true }]);
      const now = await p.pb();
      expect(now.volume).toBe(level);
      expect([now.commandId, now.commandKind, now.ackedCommandId, now.runNo, now.state]).toEqual([before.commandId, before.commandKind, before.ackedCommandId, before.runNo, before.state]);
      expect((await p.events()).at(-1)).toBe("playback.volume");
    }
    const idle = await party({ songs: 0 });
    expect((await idle.cmd(volumeRoute, { level: 20 })).status).toBe(200);
    expect((await idle.pb()).volume).toBe(20);
  });

  it("a level above 0 unmutes; level 0 does not", async () => {
    const p = await party();
    await p.cmd(muteRoute, {});
    expect((await p.pb()).muted).toBe(true);
    await p.cmd(volumeRoute, { level: 0 });
    expect(await p.pb()).toMatchObject({ volume: 0, muted: true });
    await p.cmd(volumeRoute, { level: 1 });
    expect(await p.pb()).toMatchObject({ volume: 1, muted: false });
    await p.cmd(muteRoute, {});
    await p.cmd(volumeRoute, { level: 80 });
    expect(await p.pb()).toMatchObject({ volume: 80, muted: false });
  });

  it("volume and mute are room-wide: they survive the song changing", async () => {
    const p = await party({ songs: 2 });
    await p.cmd(volumeRoute, { level: 35 });
    await p.cmd(muteRoute, {});
    await p.play();
    await p.report({ kind: "ended", runNo: (await p.pb()).runNo, positionS: 199 });
    expect(await p.pb()).toMatchObject({ volume: 35, muted: true });
  });

  it.each([[{ level: -1 }], [{ level: 101 }], [{ level: 50.5 }], [{ level: "50" }], [{ level: null }], [{ level: 1e9 }], [{}]])("refuses %j with 422 INVALID (docs/api.md: schema failure is 422) and changes nothing", async (body) => {
    const p = await party();
    await untouched(p, async () => {
      const res = await p.cmd(volumeRoute, body);
      expect([res.status, res.error?.code]).toEqual([422, "INVALID"]);
    });
    expect((await p.pb()).volume).toBe(100);
  });

  it("boundaries 0 and 100 accepted; missing key 400; bad JSON 400", async () => {
    const p = await party();
    expect((await p.cmd(volumeRoute, { level: 0 })).status).toBe(200);
    expect((await p.cmd(volumeRoute, { level: 100 })).status).toBe(200);
    expect((await p.raw(volumeRoute, JSON.stringify({ level: 5 }), {})).status).toBe(400);
    expect((await p.raw(volumeRoute, "{")).status).toBe(400);
    expect((await p.pb()).volume).toBe(100);
  });

  it("a retry replays and does not re-apply; the same key for another level is 422", async () => {
    const p = await party();
    expect((await p.cmd(volumeRoute, { level: 30 }, p.host, "volume-key-0001")).data.applied).toBe(true);
    await p.cmd(volumeRoute, { level: 60 });
    expect((await p.cmd(volumeRoute, { level: 30 }, p.host, "volume-key-0001")).data.applied).toBe(true);
    expect((await p.pb()).volume).toBe(60);
    expect((await p.cmd(volumeRoute, { level: 31 }, p.host, "volume-key-0001")).status).toBe(422);
  });
});

describe("playback/mute and playback/unmute", () => {
  it("mute sets muted (volume kept), unmute clears it; each emits playback.volume and no command id", async () => {
    const p = await party();
    await p.cmd(volumeRoute, { level: 42 });
    const before = await p.pb();
    expect((await p.cmd(muteRoute, {})).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ muted: true, volume: 42, commandId: before.commandId });
    expect((await p.events()).at(-1)).toBe("playback.volume");
    expect((await p.cmd(unmuteRoute, {})).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ muted: false, volume: 42, commandId: before.commandId });
    expect((await p.events()).at(-1)).toBe("playback.volume");
  });

  it("works in an idle room with no stage", async () => {
    const p = await party({ songs: 0, start: false });
    expect((await p.cmd(muteRoute, {})).status).toBe(200);
    expect((await p.pb()).muted).toBe(true);
    expect((await p.cmd(unmuteRoute, {})).status).toBe(200);
    expect((await p.pb()).muted).toBe(false);
  });
});

describe("playback/skip", () => {
  it("skips the current song once and calls the next; a second skip for the same song skips nothing more", async () => {
    const p = await party({ songs: 3 });
    await p.play();
    const a = (await p.pb()).reservationId!;
    const [b, c] = (await p.queueIds()).filter((x) => x !== a);
    expect((await p.hc(skipRoute, a)).data).toEqual({ applied: true });
    expect((await p.res(a)).status).toBe("SKIPPED");
    const now = await p.pb();
    expect(now).toMatchObject({ state: "CALLED", reservationId: b, buffering: false });
    expect((await p.hc(skipRoute, a)).data).toEqual({ applied: false });
    expect(await p.pb()).toMatchObject({ state: "CALLED", reservationId: b, runNo: now.runNo });
    expect([(await p.res(b)).status, (await p.res(c)).status]).toEqual(["CALLED", "PENDING"]);
  });

  it("two simultaneous skips of one song skip exactly one song", async () => {
    const p = await party({ songs: 3 });
    await p.play();
    const a = (await p.pb()).reservationId!;
    const both = await Promise.all([p.hc(skipRoute, a), p.hc(skipRoute, a)]);
    expect(both.map((r) => r.data.applied).sort()).toEqual([false, true]);
    const rows = await db().select().from(reservations);
    expect(rows.filter((r) => r.status === "SKIPPED")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "PENDING")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "CALLED")).toHaveLength(1);
  });

  it("skipping a called song is allowed; skipping the last song goes idle with no reservation", async () => {
    const p = await party({ songs: 1 });
    const a = (await p.pb()).reservationId!;
    expect((await p.pb()).state).toBe("CALLED");
    expect((await p.hc(skipRoute, a)).data.applied).toBe(true);
    expect(await p.pb()).toMatchObject({ state: "IDLE", reservationId: null, buffering: false });
  });
});

describe("playback/pause and playback/resume", () => {
  it("pause only from PLAYING, resume only from PAUSED; each issues a command id the stage acks", async () => {
    const p = await party();
    const rid = (await p.pb()).reservationId!;
    await untouched(p, async () => expect((await p.hc(pauseRoute, rid)).data).toEqual({ applied: false }));
    await p.play();
    await untouched(p, async () => expect((await p.hc(resumeRoute, rid)).data).toEqual({ applied: false }));
    expect((await p.hc(pauseRoute, rid)).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ state: "PAUSED", commandKind: "pause" });
    expect(await p.ack()).toBe(true);
    await untouched(p, async () => expect((await p.hc(pauseRoute, rid)).data).toEqual({ applied: false }));
    expect((await p.hc(resumeRoute, rid)).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ state: "PLAYING", commandKind: "resume" });
    await untouched(p, async () => expect((await p.hc(pauseRoute, NIL)).data).toEqual({ applied: false }));
  });
});

describe("stage/command", () => {
  it("the lease-holding stage can pause, resume, restart and skip with the same effects as the host routes", async () => {
    const p = await party({ songs: 3 });
    const runNo = await p.play();
    const rid = (await p.pb()).reservationId!;
    expect((await p.stageCmd("pause", rid)).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ state: "PAUSED", commandKind: "pause" });
    await p.ack();
    expect((await p.stageCmd("resume", rid)).data).toEqual({ applied: true });
    expect((await p.pb()).state).toBe("PLAYING");
    await p.ack();
    expect((await p.stageCmd("restart", rid)).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ state: "PLAYING", runNo: runNo + 1, positionS: 0, commandKind: "restart", reservationId: rid });
    expect((await p.stageCmd("restart", rid)).data).toEqual({ applied: false });
    expect((await p.stageCmd("skip", rid)).data).toEqual({ applied: true });
    expect((await p.res(rid)).status).toBe("SKIPPED");
    expect((await p.pb()).state).toBe("CALLED");
    expect((await p.stageCmd("skip", rid)).data).toEqual({ applied: false });
    expect((await p.pb()).state).toBe("CALLED");
  });

  it("wrong state or target is applied:false: pause in CALLED, restart in CALLED, unknown reservation", async () => {
    const p = await party();
    const rid = (await p.pb()).reservationId!;
    await untouched(p, async () => {
      expect((await p.stageCmd("pause", rid)).data).toEqual({ applied: false });
      expect((await p.stageCmd("restart", rid)).data).toEqual({ applied: false });
      expect((await p.stageCmd("skip", NIL)).data).toEqual({ applied: false });
    });
  });

  it("refuses seek and unknown kinds and a non-uuid reservation with 422; nothing changes", async () => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    await untouched(p, async () => {
      for (const body of [{ kind: "seek", reservationId: rid, positionS: 5 }, { kind: "volume", reservationId: rid }, { kind: "pause", reservationId: "x" }, { reservationId: rid }, { kind: "pause" }]) {
        expect((await p.stage.call(stageCommandRoute, { params: p.id, body })).status).toBe(422);
      }
    });
  });

  it("a replaced stage gets 403 REMOVED; a paired-but-unstarted new stage is not the lease holder; a lapsed lease is applied:false", async () => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    const fresh = await pairStage(p.host, p.roomId);
    const old = await p.stageCmd("pause", rid);
    expect([old.status, old.error?.code]).toEqual([403, "REMOVED"]);
    await untouched(p, async () => expect((await p.stageCmd("pause", rid, fresh.stage)).data).toEqual({ applied: false }));
    expect((await fresh.stage.call(startRoute, { params: p.id })).status).toBe(200);
    expect((await p.pb()).state).toBe("PLAYING");
    await db().update(playback).set({ leaseExpiresAt: new Date(Date.now() - 60_000) }).where(eq(playback.roomId, p.roomId));
    await untouched(p, async () => expect((await p.stageCmd("pause", rid, fresh.stage)).data).toEqual({ applied: false }));
    expect((await p.report({ kind: "loading", runNo: 1 })).status).toBe(403);
  });

  it("an unstarted stage cannot report: 409 STAGE_NOT_ACTIVE", async () => {
    const p = await party({ songs: 1, start: false });
    const res = await p.report({ kind: "loading", runNo: 0 });
    expect([res.status, res.error?.code]).toEqual([409, "STAGE_NOT_ACTIVE"]);
  });

  it("two simultaneous keyboard skips skip one song", async () => {
    const p = await party({ songs: 3 });
    await p.play();
    const rid = (await p.pb()).reservationId!;
    const both = await Promise.all([p.stageCmd("skip", rid), p.stageCmd("skip", rid)]);
    expect(both.map((r) => r.data.applied).sort()).toEqual([false, true]);
    expect((await db().select().from(reservations)).filter((r) => r.status === "SKIPPED")).toHaveLength(1);
  });
});

describe("stage/report: pause and play adoption", () => {
  it("an unexpected paused with no command pending is adopted (PAUSED, position kept, playback.paused); an unexpected playing likewise", async () => {
    const p = await party();
    const runNo = await p.play(200, 5);
    expect((await p.report({ kind: "paused", runNo, positionS: 66 })).data).toEqual({ applied: true });
    expect(await p.pb()).toMatchObject({ state: "PAUSED", positionS: 66 });
    expect((await p.events()).at(-1)).toBe("playback.paused");
    expect((await p.report({ kind: "playing", runNo, positionS: 67 })).data.applied).toBe(true);
    expect(await p.pb()).toMatchObject({ state: "PLAYING", positionS: 67 });
    expect((await p.events()).at(-1)).toBe("playback.playing");
  });

  it("a stale paused while a command is unacknowledged is ignored (after resume, after restart), adopted once acked", async () => {
    const p = await party();
    const runNo = await p.play();
    const rid = (await p.pb()).reservationId!;
    await p.hc(pauseRoute, rid);
    await p.ack();
    await p.hc(resumeRoute, rid);
    await untouched(p, async () => expect((await p.report({ kind: "paused", runNo, positionS: 9 })).data).toEqual({ applied: false }));
    expect((await p.pb()).state).toBe("PLAYING");
    await p.ack();
    expect((await p.report({ kind: "paused", runNo, positionS: 9 })).data.applied).toBe(true);
    await p.hc(resumeRoute, rid);
    await p.ack();
    await p.hc(restartRoute, rid);
    expect((await p.report({ kind: "paused", runNo: runNo + 1, positionS: 0 })).data).toEqual({ applied: false });
    expect((await p.pb()).state).toBe("PLAYING");
  });

  it("a stale playing while a pause is unacknowledged is ignored; adopted once acked", async () => {
    const p = await party();
    const runNo = await p.play();
    await p.hc(pauseRoute, (await p.pb()).reservationId!);
    await untouched(p, async () => expect((await p.report({ kind: "playing", runNo, positionS: 12 })).data).toEqual({ applied: false }));
    expect((await p.pb()).state).toBe("PAUSED");
    await p.ack();
    expect((await p.report({ kind: "playing", runNo, positionS: 12 })).data.applied).toBe(true);
    expect((await p.pb()).state).toBe("PLAYING");
  });
});

describe("stage/report: buffering", () => {
  it("only in PLAYING or PAUSED: ignored in CALLED, LOADING and idle; sets the flag plus one event", async () => {
    const p = await party({ songs: 1 });
    const runNo = (await p.pb()).runNo;
    await untouched(p, async () => expect((await p.report({ kind: "buffering", runNo })).data).toEqual({ applied: false }));
    await p.report({ kind: "loading", runNo });
    await untouched(p, async () => expect((await p.report({ kind: "buffering", runNo })).data).toEqual({ applied: false }));
    await p.report({ kind: "playing", runNo, positionS: 0, durationS: 100 });
    expect((await p.report({ kind: "buffering", runNo })).data).toEqual({ applied: true });
    expect((await p.pb()).buffering).toBe(true);
    expect((await p.events()).at(-1)).toBe("playback.buffering");
    await untouched(p, async () => expect((await p.report({ kind: "buffering", runNo })).data).toEqual({ applied: false }));
    await p.report({ kind: "ended", runNo, positionS: 99 });
    expect((await p.pb()).state).toBe("IDLE");
    await untouched(p, async () => expect((await p.report({ kind: "buffering", runNo })).data).toEqual({ applied: false }));
  });

  it("is cleared by playing (with an event), paused, a retrying error, skip, ended and a failing error", async () => {
    const p = await party({ songs: 5 });
    let runNo = await p.play();
    await p.report({ kind: "buffering", runNo });
    expect((await p.report({ kind: "playing", runNo, positionS: 3 })).data.applied).toBe(true);
    expect([(await p.pb()).buffering, (await p.events()).at(-1)]).toEqual([false, "playback.playing"]);
    await p.report({ kind: "buffering", runNo });
    expect((await snap(p.miguel, p.roomId)).data.playback!.buffering).toBe(true);
    await p.report({ kind: "paused", runNo, positionS: 4 });
    expect((await p.pb()).buffering).toBe(false);
    await p.report({ kind: "playing", runNo, positionS: 4 });
    await p.report({ kind: "buffering", runNo });
    await p.report({ kind: "error", runNo, code: 5 });
    expect(await p.pb()).toMatchObject({ buffering: false, state: "LOADING" });
    runNo = (await p.pb()).runNo;
    await p.report({ kind: "playing", runNo, positionS: 0, durationS: 200 });
    await p.report({ kind: "buffering", runNo });
    await p.hc(skipRoute, (await p.pb()).reservationId!);
    expect((await p.pb()).buffering).toBe(false);
    runNo = await p.play();
    await p.report({ kind: "buffering", runNo });
    await p.report({ kind: "ended", runNo, positionS: 199 });
    expect((await p.pb()).buffering).toBe(false);
    runNo = await p.play();
    await p.report({ kind: "buffering", runNo });
    await p.report({ kind: "error", runNo, code: 100 });
    expect((await p.pb()).buffering).toBe(false);
  });

  it("buffering from before a restart is stale", async () => {
    const p = await party();
    const runNo = await p.play();
    await p.hc(restartRoute, (await p.pb()).reservationId!);
    expect((await p.report({ kind: "buffering", runNo })).data).toEqual({ applied: false, stale: true });
    expect((await p.pb()).buffering).toBe(false);
  });

  it("a paused report that clears buffering while PAUSED must reach the phones (an event), or guests stay on Buffering", async () => {
    const p = await party();
    const runNo = await p.play();
    await p.hc(pauseRoute, (await p.pb()).reservationId!);
    await p.ack();
    await p.report({ kind: "buffering", runNo });
    expect((await p.pb()).buffering).toBe(true);
    const before = await p.revision();
    await p.report({ kind: "paused", runNo, positionS: 8 });
    expect((await p.pb()).buffering).toBe(false);
    expect(await p.revision()).toBeGreaterThan(before);
  });
});

describe("stage/report: errors", () => {
  it.each([[2, "UNAVAILABLE"], [100, "UNAVAILABLE"], [101, "RESTRICTED"], [150, "RESTRICTED"]] as const)("error %s: availability %s, NEEDS_REPLACEMENT keeping its place, next song called, one playback.failed log line", async (code, availability) => {
    const warn = vi.spyOn(log, "warn");
    const p = await party({ songs: 2 });
    const runNo = await p.play();
    const a = (await p.pb()).reservationId!;
    expect((await p.report({ kind: "error", runNo, code })).data).toEqual({ applied: true });
    const row = await p.res(a);
    expect(row.status).toBe("NEEDS_REPLACEMENT");
    expect(row.failure).toMatchObject({ code, availability });
    const now = await p.pb();
    expect(now).toMatchObject({ state: "CALLED", runNo: runNo + 1 });
    expect(now.reservationId).not.toBe(a);
    const queued = (await p.hostSnap()).queue.find((q) => q.id === a)!;
    expect([queued.status, queued.failure?.code]).toEqual(["NEEDS_REPLACEMENT", code]);
    expect(warn).toHaveBeenCalledWith("playback.failed", expect.objectContaining({ roomId: p.roomId, reservationId: a, code, availability, runNo }));
    warn.mockRestore();
  });

  it.each([[5], ["timeout"], [999]] as const)("error %s: one reload (LOADING, runNo+1, same song), then the second failure fails it as TEMPORARY_ERROR and calls the next song", async (code) => {
    const p = await party({ songs: 2 });
    const runNo = await p.play();
    const a = (await p.pb()).reservationId!;
    expect((await p.report({ kind: "error", runNo, code })).data.applied).toBe(true);
    expect(await p.pb()).toMatchObject({ state: "LOADING", reservationId: a, runNo: runNo + 1, positionS: 0 });
    expect((await p.res(a)).status).not.toBe("NEEDS_REPLACEMENT");
    expect((await p.report({ kind: "error", runNo, code })).data).toEqual({ applied: false, stale: true });
    expect((await p.report({ kind: "error", runNo: runNo + 1, code })).data.applied).toBe(true);
    expect((await p.res(a)).status).toBe("NEEDS_REPLACEMENT");
    expect((await p.res(a)).failure).toMatchObject({ code, availability: "TEMPORARY_ERROR" });
    expect((await p.pb()).reservationId).not.toBe(a);
    expect((await p.pb()).state).toBe("CALLED");
  });

  it("an error with a bad code is 422; an error after the song ended or in an idle room is ignored", async () => {
    const p = await party({ songs: 1 });
    const runNo = await p.play();
    expect((await p.report({ kind: "error", runNo, code: "boom" })).status).toBe(422);
    expect((await p.report({ kind: "error", runNo })).status).toBe(422);
    await p.report({ kind: "ended", runNo, positionS: 199 });
    expect((await p.report({ kind: "error", runNo, code: 100 })).data.applied).toBe(false);
    expect((await p.report({ kind: "error", runNo: (await p.pb()).runNo, code: 100 })).data.applied).toBe(false);
    expect((await db().select().from(reservations))[0].status).toBe("COMPLETED");
  });

  it("only 100/101/150 count against the catalog version, and only once two rooms agree; 2, 5 and 153 never do", async () => {
    const [song] = await db().insert(songs).values({ title: "Tadhana", artist: "Up Dharma Down" }).returning({ id: songs.id });
    const mk = async (n: number) => (await db().insert(karaokeVersions).values({ songId: song.id, videoId: vid(n), label: `V${n}`, status: "PUBLISHED" }).returning({ id: karaokeVersions.id }))[0].id;
    const versions = { 100: await mk(10), 101: await mk(11), 150: await mk(12), 2: await mk(13), 5: await mk(14), 153: await mk(15) };
    const version = async (id: string) => (await db().select().from(karaokeVersions).where(eq(karaokeVersions.id, id)))[0];
    const failIn = async (versionId: string, code: number) => {
      const p = await party({ songs: 0 });
      await p.miguel.call(reserveRoute, { params: p.id, body: { versionId } });
      const runNo = (await p.pb()).runNo;
      await p.report({ kind: "error", runNo, code });
      if (code === 5) await p.report({ kind: "error", runNo: (await p.pb()).runNo, code });
    };
    for (const code of [100, 101, 150, 2, 5, 153] as const) {
      await failIn(versions[code], code);
      await failIn(versions[code], code);
    }
    for (const code of [100, 101, 150] as const) expect([code, (await version(versions[code])).status]).toEqual([code, "UNAVAILABLE"]);
    for (const code of [2, 5, 153] as const) expect([code, (await version(versions[code])).status, (await version(versions[code])).failureCount]).toEqual([code, "PUBLISHED", 0]);
  });
});

describe("stage/report: error 153 (D-B)", () => {
  it.each(["LOADING", "PLAYING"] as const)("153 while %s: song and queue held, stageState config_error, no failure recorded, no next song", async (st) => {
    const p = await party({ songs: 3 });
    let runNo: number;
    if (st === "PLAYING") runNo = await p.play();
    else {
      runNo = (await p.pb()).runNo;
      await p.report({ kind: "loading", runNo });
    }
    const a = (await p.pb()).reservationId!;
    const order = await p.queueIds();
    expect((await p.report({ kind: "error", runNo, code: 153 })).data.applied).toBe(true);
    expect(await p.pb()).toMatchObject({ state: st, reservationId: a, runNo });
    expect((await p.hostSnap()).stageState).toBe("config_error");
    const r = await p.res(a);
    expect([r.status === "NEEDS_REPLACEMENT", r.failure]).toEqual([false, null]);
    expect(await p.queueIds()).toEqual(order);
    const rows = await db().select().from(reservations);
    expect(rows.filter((x) => x.status === "NEEDS_REPLACEMENT")).toHaveLength(0);
    expect(rows.filter((x) => x.status === "CALLED" || x.status === "PLAYING")).toHaveLength(1);
    expect(Object.keys((await snap(p.miguel, p.roomId)).data)).not.toContain("stageState");
  });

  it("a later playing clears config_error; a host Skip ends the held song as usual and calls the next one", async () => {
    const p = await party({ songs: 3 });
    const runNo = await p.play();
    await p.report({ kind: "error", runNo, code: 153 });
    expect((await p.report({ kind: "playing", runNo, positionS: 2 })).data.applied).toBe(true);
    expect((await p.hostSnap()).stageState).toBe("ok");
    await p.report({ kind: "error", runNo, code: 153 });
    const a = (await p.pb()).reservationId!;
    expect((await p.hc(skipRoute, a)).data.applied).toBe(true);
    expect((await p.res(a)).status).toBe("SKIPPED");
    expect((await p.pb()).state).toBe("CALLED");
    expect((await p.pb()).reservationId).not.toBe(a);
  });

  it("a stale 153, and 153 in an idle room, change nothing", async () => {
    const p = await party({ songs: 1 });
    const runNo = await p.play();
    expect((await p.report({ kind: "error", runNo: runNo - 1, code: 153 })).data).toEqual({ applied: false, stale: true });
    expect((await p.hostSnap()).stageState).not.toBe("config_error");
    await p.report({ kind: "ended", runNo, positionS: 199 });
    await p.report({ kind: "error", runNo: (await p.pb()).runNo, code: 153 });
    expect((await p.hostSnap()).stageState).not.toBe("config_error");
  });
});

describe("stage/report: ended, duplicates and the empty queue", () => {
  it("ended completes the song and calls the next; a duplicate ended (simultaneous and later) advances once", async () => {
    const p = await party({ songs: 3 });
    const runNo = await p.play();
    const a = (await p.pb()).reservationId!;
    const both = await Promise.all([p.report({ kind: "ended", runNo, positionS: 199 }), p.report({ kind: "ended", runNo, positionS: 199 })]);
    expect(both.map((r) => r.data.applied).sort()).toEqual([false, true]);
    expect((await p.report({ kind: "ended", runNo, positionS: 199 })).data).toEqual({ applied: false, stale: true });
    const rows = await db().select().from(reservations);
    expect(rows.filter((r) => r.status === "COMPLETED").map((r) => r.id)).toEqual([a]);
    expect(rows.filter((r) => r.status === "CALLED")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "PENDING")).toHaveLength(1);
    expect(await p.pb()).toMatchObject({ state: "CALLED", runNo: runNo + 1 });
  });

  it("ended with an empty queue goes IDLE (no reservation, no buffering) and a duplicate does nothing", async () => {
    const p = await party({ songs: 1 });
    const runNo = await p.play();
    await p.report({ kind: "ended", runNo, positionS: 199 });
    expect(await p.pb()).toMatchObject({ state: "IDLE", reservationId: null, buffering: false });
    await untouched(p, async () => expect((await p.report({ kind: "ended", runNo, positionS: 199 })).data.applied).toBe(false));
    expect((await db().select().from(reservations))[0].status).toBe("COMPLETED");
  });

  it("ended while a break is pending goes to BREAK, not the next song", async () => {
    const p = await party({ songs: 2 });
    const runNo = await p.play();
    await db().update(playback).set({ breakPending: true }).where(eq(playback.roomId, p.roomId));
    await p.report({ kind: "ended", runNo, positionS: 199 });
    expect((await p.pb()).state).toBe("BREAK");
  });

  it("report validation: unknown kind, missing runNo or positionS, negative or huge positionS are 422", async () => {
    const p = await party();
    const runNo = await p.play();
    await untouched(p, async () => {
      for (const body of [{ kind: "bogus", runNo }, { kind: "ended" }, { kind: "paused", runNo }, { kind: "ended", runNo, positionS: -1 }, { kind: "paused", runNo, positionS: 100001 }, { kind: "playing", runNo: 1.5 }, { kind: "buffering" }]) {
        expect([JSON.stringify(body), (await p.report(body)).status]).toEqual([JSON.stringify(body), 422]);
      }
    });
  });
});

describe("stage/ack", () => {
  it("acks the newest command once; an older id, an unknown id and a repeat are acked:false; a non-uuid is 422", async () => {
    const p = await party();
    await p.play();
    const rid = (await p.pb()).reservationId!;
    await p.hc(pauseRoute, rid);
    const oldId = (await p.pb()).commandId!;
    await p.hc(resumeRoute, rid);
    const newId = (await p.pb()).commandId!;
    expect(newId).not.toBe(oldId);
    const ack = (id: string) => p.stage.call<{ acked: boolean }>(ackRoute, { params: p.id, body: { commandId: id } });
    expect((await ack(oldId)).data).toEqual({ acked: false });
    expect((await ack(NIL)).data).toEqual({ acked: false });
    expect((await ack(newId)).data).toEqual({ acked: true });
    expect((await ack(newId)).data).toEqual({ acked: false });
    expect((await p.stage.call(ackRoute, { params: p.id, body: { commandId: "x" } })).status).toBe(422);
    expect((await p.pb()).ackedCommandId).toBe(newId);
    expect((await p.events()).at(-1)).toBe("playback.acked");
  });
});

describe("GET room snapshot and GET stage/snapshot", () => {
  it("host and stage see commandKind, volume, muted, buffering and agree", async () => {
    const p = await party();
    const runNo = await p.play();
    await p.hc(seekRoute, (await p.pb()).reservationId!, { positionS: 20 });
    await p.cmd(volumeRoute, { level: 33 });
    await p.cmd(muteRoute, {});
    await p.ack();
    await p.report({ kind: "buffering", runNo });
    const host = (await p.hostSnap()).playback!;
    const stage = (await p.stage.call<StageSnapshot>(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).data.playback;
    for (const view of [host, stage]) expect(view).toMatchObject({ commandKind: "seek", volume: 33, muted: true, buffering: true, state: "PLAYING" });
    expect(stage).toEqual(host);
  });

  it("a room that never played: volume 100, muted false, buffering false, commandKind null", async () => {
    const p = await party({ songs: 0, start: false });
    expect(await p.pb()).toMatchObject({ volume: 100, muted: false, buffering: false, commandKind: null, state: "IDLE" });
  });

  it("guests get buffering but never volume, muted, commandKind or stageState; a waiting guest gets no playback", async () => {
    const p = await party({ approval: true });
    const waiting = (await guestJoins(p.roomId, p.code, "Ana")).guest;
    const runNo = await p.play();
    await p.cmd(volumeRoute, { level: 33 });
    await p.cmd(muteRoute, {});
    await p.hc(restartRoute, (await p.pb()).reservationId!);
    await p.report({ kind: "buffering", runNo: runNo + 1 });
    const g = (await snap(p.kovie, p.roomId)).data;
    expect(g.playback).toMatchObject({ buffering: true, state: "PLAYING" });
    for (const key of ["volume", "muted", "commandKind"]) expect(Object.keys(g.playback!)).not.toContain(key);
    expect(Object.keys(g)).not.toContain("stageState");
    expect(JSON.stringify(g)).not.toMatch(/config_error|"volume"|"muted"|commandKind/);
    expect((await snap(waiting, p.roomId)).data.playback).toBeNull();
  });

  it("after a restart a guest sees the same reservation, position 0 and the same queue", async () => {
    const p = await party({ songs: 3 });
    await p.play(200, 90);
    const rid = (await p.pb()).reservationId!;
    const before = (await snap(p.miguel, p.roomId)).data.queue.map((q) => [q.id, q.status, q.position]);
    await p.hc(restartRoute, rid);
    const after = (await snap(p.miguel, p.roomId)).data;
    expect(after.playback).toMatchObject({ reservationId: rid, positionS: 0, state: "PLAYING" });
    expect(after.queue.map((q) => [q.id, q.status, q.position])).toEqual(before);
  });

  it("the stage snapshot does not carry the host-only stageState", async () => {
    const p = await party();
    const runNo = await p.play();
    await p.report({ kind: "error", runNo, code: 153 });
    const s = (await p.stage.call<StageSnapshot>(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).data;
    expect(Object.keys(s)).not.toContain("stageState");
    expect(s.playback).toMatchObject({ state: "PLAYING", volume: 100, muted: false });
  });
});
