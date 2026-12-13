import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as settingsRoute } from "@/app/api/rooms/[id]/settings/route";
import { POST as lockRoute } from "@/app/api/rooms/[id]/lock/route";
import { POST as unlockRoute } from "@/app/api/rooms/[id]/unlock/route";
import { POST as closeRoute } from "@/app/api/rooms/[id]/close/route";
import { POST as rejectRoute } from "@/app/api/rooms/[id]/participants/[pid]/reject/route";
import { POST as approveRoute } from "@/app/api/rooms/[id]/participants/[pid]/approve/route";
import { POST as disconnectRoute } from "@/app/api/rooms/[id]/stage/disconnect/route";
import { POST as clearRoute } from "@/app/api/rooms/[id]/queue/clear/route";
import { POST as pairingRoute } from "@/app/api/rooms/[id]/stage/pairing/route";
import { POST as reserveRoute } from "@/app/api/rooms/[id]/reservations/route";
import { POST as reportRoute } from "@/app/api/rooms/[id]/stage/report/route";
import { POST as heartbeatRoute } from "@/app/api/rooms/[id]/stage/heartbeat/route";
import { GET as stageSnapshotRoute } from "@/app/api/rooms/[id]/stage/snapshot/route";
import { participants, playback, reservations, roomEvents, rooms } from "@/server/db/schema";
import { deleteExpiredRooms } from "@/server/maintenance/cleanup";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";
import { guestJoins, newParty, pairStage, snap } from "./helpers/party";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
const vid = (n: number) => `vid${String(n).padStart(8, "0")}`;

beforeEach(async () => {
  await resetDb();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "Song", author_name: "Channel" }), { status: 200 })));
});

async function party(settings: Record<string, unknown> = {}) {
  const p = await newParty(new Browser(), { settings });
  const miguel = (await guestJoins(p.roomId, p.code, "Miguel")).guest;
  const id = { id: p.roomId };
  const reserve = async (who: Browser, n: number) => (await who.call<{ id: string }>(reserveRoute, { params: id, body: { videoId: vid(n) } })).data.id;
  const room = async () => (await db().select().from(rooms).where(eq(rooms.id, p.roomId)))[0];
  const eventCount = async () => (await db().select().from(roomEvents).where(eq(roomEvents.roomId, p.roomId))).length;
  return { ...p, miguel, id, reserve, room, eventCount };
}

describe("permissions on the host controls", () => {
  const routes = [
    ["settings", settingsRoute, { reservationsOpen: false }],
    ["lock", lockRoute, {}],
    ["unlock", unlockRoute, {}],
    ["close", closeRoute, {}],
    ["reject", rejectRoute, {}],
    ["stage/disconnect", disconnectRoute, {}],
    ["queue/clear", clearRoute, {}],
  ] as const;

  it.each(routes)("%s: a guest gets 403, the stage and a stranger with the invite code get 404, and nothing changes", async (_name, route, body) => {
    const p = await party({ guestApproval: true });
    const { guest: waiting } = await guestJoins(p.roomId, p.code, "Ana");
    const pid = (await snap(p.host, p.roomId)).data.participants.find((x) => x.name === "Ana")!.id;
    const { stage } = await pairStage(p.host, p.roomId, { start: true });
    const params = { id: p.roomId, pid };
    const before = await p.eventCount();
    await db().update(participants).set({ approval: "APPROVED" }).where(eq(participants.displayName, "Miguel"));
    for (const who of [p.miguel, waiting]) expect((await who.call(route, { params, body })).status).toBe(403);
    expect((await stage.call(route, { params, body })).status).toBe(404);
    expect((await new Browser().call(route, { params, body })).status).toBe(404);
    expect(await p.eventCount()).toBe(before);
    expect((await p.room()).status).toBe("OPEN");
  });
});

describe("settings", () => {
  it("changes each key on its own and logs only what changed", async () => {
    const p = await party();
    const set = (body: unknown) => p.host.call(settingsRoute, { params: p.id, body });
    expect((await set({ reservationsOpen: false })).status).toBe(200);
    expect((await set({ guestApproval: true })).status).toBe(200);
    expect((await set({ maxPending: 7 })).status).toBe(200);
    const { settings } = await p.room();
    expect(settings).toMatchObject({ reservationsOpen: false, guestApproval: true, maxPending: 7, queueMode: "fair" });
    const before = await p.eventCount();
    expect((await set({ maxPending: 7 })).status).toBe(200);
    expect(await p.eventCount()).toBe(before);
    expect((await snap(p.miguel, p.roomId)).data.room.settings.reservationsOpen).toBe(false);
  });

  it.each([[{}], [{ maxPending: 0 }], [{ maxPending: 11 }], [{ maxPending: 2.5 }], [{ reservationsOpen: "no" }], [{ queueMode: "fifo" }], [{ countdownS: 3 }]])("refuses %j with 422", async (body) => {
    const p = await party();
    const res = await p.host.call(settingsRoute, { params: p.id, body });
    expect(res.status).toBe(422);
  });

  it("lowering songs per person cancels nothing, and closed reservations stop guests", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    await p.reserve(p.miguel, 2);
    await p.host.call(settingsRoute, { params: p.id, body: { maxPending: 1, reservationsOpen: false } });
    expect((await snap(p.miguel, p.roomId)).data.mine).toHaveLength(2);
    expect((await p.miguel.call(reserveRoute, { params: p.id, body: { videoId: vid(3) } })).status).toBe(409);
  });

  it("turning approval off leaves a waiting guest waiting", async () => {
    const p = await party({ guestApproval: true });
    const { guest } = await guestJoins(p.roomId, p.code, "Ana");
    await p.host.call(settingsRoute, { params: p.id, body: { guestApproval: false } });
    expect((await snap(guest, p.roomId)).data.me.approval).toBe("PENDING");
  });
});

describe("lock", () => {
  it("refuses new joins while locked, keeps guests already in, and unlock opens it again", async () => {
    const p = await party();
    expect((await p.host.call(lockRoute, { params: p.id })).status).toBe(200);
    expect((await p.room()).status).toBe("LOCKED");
    const refused = await guestJoins(p.roomId, p.code, "Late");
    expect([refused.res.status, refused.res.error?.code]).toEqual([403, "ROOM_LOCKED"]);
    expect((await snap(p.miguel, p.roomId)).status).toBe(200);
    expect(await p.reserve(p.miguel, 1)).toBeTruthy();
    const before = await p.eventCount();
    await p.host.call(lockRoute, { params: p.id });
    expect(await p.eventCount()).toBe(before);
    expect((await p.host.call(unlockRoute, { params: p.id })).status).toBe(200);
    expect((await guestJoins(p.roomId, p.code, "Late")).res.status).toBe(201);
  });
});

describe("reject", () => {
  it("revokes a waiting guest, tells them why (also after reload), and a rejoin is a new waiting row", async () => {
    const p = await party({ guestApproval: true });
    const { guest } = await guestJoins(p.roomId, p.code, "Ana");
    const pid = (await snap(p.host, p.roomId)).data.participants.find((x) => x.name === "Ana")!.id;
    expect((await p.host.call(rejectRoute, { params: { id: p.roomId, pid } })).data).toEqual({ rejected: true });
    const after = await snap(guest, p.roomId);
    expect([after.status, after.error?.code]).toEqual([403, "REMOVED"]);
    expect(after.error).toMatchObject({ details: { reason: "rejected" } });
    expect((await snap(p.host, p.roomId)).data.participants.map((x) => x.name)).not.toContain("Ana");
    const [row] = await db().select().from(participants).where(eq(participants.id, pid));
    expect(row.approval).toBe("REJECTED");

    const again = await guestJoins(p.roomId, p.code, "Ana", guest);
    expect(again.res.status).toBe(201);
    const back = (await snap(guest, p.roomId)).data;
    expect([back.me.approval, back.me.participantId === pid]).toEqual(["PENDING", false]);
  });

  it("will not reject someone already in", async () => {
    const p = await party();
    const pid = (await snap(p.host, p.roomId)).data.participants.find((x) => x.name === "Miguel")!.id;
    const res = await p.host.call(rejectRoute, { params: { id: p.roomId, pid } });
    expect([res.status, res.error?.code]).toEqual([409, "NOT_PENDING"]);
    expect((await p.host.call(approveRoute, { params: { id: p.roomId, pid } })).status).toBe(200);
  });
});

describe("close", () => {
  it("ends the party: changes refused, playback idle, lease cleared, still readable, then cleaned up", async () => {
    const p = await party();
    const { stage } = await pairStage(p.host, p.roomId, { start: true });
    const a = await p.reserve(p.miguel, 1);
    const pb = (await snap(p.host, p.roomId)).data.playback!;
    await stage.call(reportRoute, { params: p.id, body: { kind: "playing", runNo: pb.runNo, positionS: 0, durationS: 200 } });
    expect((await p.host.call(closeRoute, { params: p.id })).status).toBe(200);

    expect((await p.room()).status).toBe("CLOSED");
    const [row] = await db().select().from(playback).where(eq(playback.roomId, p.roomId));
    expect([row.state, row.reservationId, row.stageParticipantId, row.leaseExpiresAt]).toEqual(["IDLE", null, null, null]);
    expect((await snap(p.miguel, p.roomId)).data.room.status).toBe("CLOSED");
    expect((await stage.call<{ room: { status: string } }>(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).data.room.status).toBe("CLOSED");
    expect((await stage.call<{ connected: boolean }>(heartbeatRoute, { params: p.id })).data.connected).toBe(false);

    for (const [who, route, body] of [[p.miguel, reserveRoute, { videoId: vid(2) }], [p.host, lockRoute, {}], [p.host, closeRoute, {}], [p.host, clearRoute, {}], [p.host, pairingRoute, {}]] as const) {
      const res = await who.call(route, { params: p.id, body });
      expect([res.status, res.error?.code]).toEqual([409, "ROOM_CLOSED"]);
    }
    expect((await db().select().from(reservations).where(eq(reservations.id, a)))[0]).toBeTruthy();
    expect((await guestJoins(p.roomId, p.code, "Late")).res.error?.code).toBe("ROOM_CLOSED");

    await db().update(rooms).set({ expiresAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) }).where(eq(rooms.id, p.roomId));
    expect(await deleteExpiredRooms(db())).toBe(1);
  });
});

describe("stage disconnect", () => {
  it("refuses the old stage credential with reason 'disconnected', keeps playback, and a new pairing works", async () => {
    const p = await party();
    const { stage } = await pairStage(p.host, p.roomId, { start: true });
    await p.reserve(p.miguel, 1);
    expect((await p.host.call(disconnectRoute, { params: p.id })).data).toEqual({ disconnected: true });
    const refused = await stage.call(stageSnapshotRoute, { method: "GET", params: p.id, key: null });
    expect([refused.status, refused.error]).toMatchObject([403, { code: "REMOVED", details: { reason: "disconnected" } }]);
    const host = (await snap(p.host, p.roomId)).data;
    expect([host.playback?.stage, host.playback?.state]).toEqual(["none", "CALLED"]);
    expect((await p.host.call(disconnectRoute, { params: p.id })).data).toEqual({ disconnected: false });

    const { stage: again } = await pairStage(p.host, p.roomId, { start: true });
    expect((await again.call(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).status).toBe(200);
    expect((await snap(p.host, p.roomId)).data.playback?.stage).toBe("connected");
  });

  it("tells a stage that another screen replaced it", async () => {
    const p = await party();
    const { stage } = await pairStage(p.host, p.roomId, { start: true });
    await pairStage(p.host, p.roomId);
    const res = await stage.call(stageSnapshotRoute, { method: "GET", params: p.id, key: null });
    expect(res.error).toMatchObject({ code: "REMOVED", details: { reason: "replaced" } });
  });
});

describe("clear queue", () => {
  it("cancels only waiting songs and songs needing a new video; the one being sung keeps going", async () => {
    const p = await party();
    const { stage } = await pairStage(p.host, p.roomId, { start: true });
    const failed = await p.reserve(p.miguel, 1);
    const singing = await p.reserve(p.host, 2);
    const waiting = await p.reserve(p.miguel, 3);
    const report = (body: Record<string, unknown>) => stage.call(reportRoute, { params: p.id, body });
    // Song 1 is called; fail it permanently so song 2 is called, then walk song 2 to playing.
    let pb = (await snap(p.host, p.roomId)).data.playback!;
    await report({ kind: "playing", runNo: pb.runNo, positionS: 0 });
    await report({ kind: "error", runNo: pb.runNo, code: 150 });
    pb = (await snap(p.host, p.roomId)).data.playback!;
    expect(pb.reservationId).toBe(singing);
    await report({ kind: "playing", runNo: pb.runNo, positionS: 0 });

    expect((await p.host.call(clearRoute, { params: p.id })).data).toEqual({ cleared: 2 });
    const status = async (rid: string) => (await db().select().from(reservations).where(eq(reservations.id, rid)))[0].status;
    expect([await status(failed), await status(singing), await status(waiting)]).toEqual(["CANCELLED", "PLAYING", "CANCELLED"]);
    expect((await snap(p.host, p.roomId)).data.playback?.state).toBe("PLAYING");
    expect((await p.host.call(clearRoute, { params: p.id })).data).toEqual({ cleared: 0 });
  });
});

describe("active song counts", () => {
  it("counts waiting, called and playing songs per person for the host only", async () => {
    const p = await party({ guestApproval: true });
    await db().update(participants).set({ approval: "APPROVED" }).where(eq(participants.displayName, "Miguel"));
    await guestJoins(p.roomId, p.code, "Ana");
    await pairStage(p.host, p.roomId, { start: true });
    await p.reserve(p.miguel, 1);
    await p.reserve(p.miguel, 2);
    await p.reserve(p.host, 3);
    const people = (await snap(p.host, p.roomId)).data.participants;
    expect(Object.fromEntries(people.map((x) => [x.name, x.activeSongs]))).toEqual({ "Ate Joy": 1, Miguel: 2, Ana: 0 });
    expect((await snap(p.miguel, p.roomId)).data.participants.every((x) => x.activeSongs === undefined)).toBe(true);
  });
});
