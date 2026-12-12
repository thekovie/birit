import { findInvite } from "@/server/rooms/join";
import { randomUUID } from "node:crypto";
import { limitJoin } from "@/server/rooms/limiters";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createRoom } from "@/app/api/rooms/route";
import { GET as snapshot } from "@/app/api/rooms/[id]/route";
import { POST as join } from "@/app/api/rooms/[id]/join/route";
import { POST as recover } from "@/app/api/rooms/[id]/recover/route";
import { POST as regenerate } from "@/app/api/rooms/[id]/invite/regenerate/route";
import { POST as removeGuest } from "@/app/api/rooms/[id]/participants/[pid]/remove/route";
import { POST as approveGuest } from "@/app/api/rooms/[id]/participants/[pid]/approve/route";
import type { RoomSnapshot } from "@/lib/snapshot";
import { createTieredLimiter } from "@/server/auth/rate-limit";
import { participants, roomEvents, rooms } from "@/server/db/schema";
import { deleteExpiredRooms } from "@/server/maintenance/cleanup";
import { hub } from "@/server/realtime/hub";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

type Created = { id: string; recoveryCode: string };

async function newParty(host = new Browser(), body: Record<string, unknown> = {}) {
  const res = await host.call<Created>(createRoom, { body: { hostName: "Ate Joy", ...body } });
  expect(res.status).toBe(201);
  const [room] = await testDb().select().from(rooms).where(eq(rooms.id, res.data.id));
  return { host, roomId: res.data.id, hostCode: res.data.recoveryCode, code: room.code };
}

async function guestJoins(roomId: string, code: string, name = "Kuya Ben", guest = new Browser()) {
  const res = await guest.call<Created>(join, { params: { id: roomId }, body: { code, name } });
  return { guest, res };
}

const snap = (b: Browser, roomId: string) => b.call<RoomSnapshot>(snapshot, { method: "GET", params: { id: roomId }, key: null });

beforeEach(async () => {
  await resetDb();
});

describe("create room", () => {
  it("makes a host with a cookie, a recovery code and the default settings", async () => {
    const { host, roomId, hostCode, code } = await newParty();
    expect(hostCode).toMatch(/^[0-9A-Z]{8}$/);
    expect(code).toMatch(/^[0-9A-Z]{6}$/);
    expect(host.cookieFor(roomId)).toBeTruthy();
    const { data } = await snap(host, roomId);
    expect(data.me.role).toBe("HOST");
    expect(data.room.name).toBe("Ate Joy’s Party");
    expect(data.room.settings).toEqual({ queueMode: "fair", maxPending: 3, guestApproval: false, autoAdvance: true, guestPlayback: false, countdownS: 5, reservationsOpen: true });
    expect(data.participants.map((p) => p.name)).toEqual(["Ate Joy"]);
  });

  it("takes a party name and the advanced settings", async () => {
    const { host, roomId } = await newParty(new Browser(), { roomName: "Birthday ni Lola", settings: { queueMode: "fifo", maxPending: 5, guestApproval: true } });
    const { data } = await snap(host, roomId);
    expect(data.room.name).toBe("Birthday ni Lola");
    expect(data.room.settings).toMatchObject({ queueMode: "fifo", maxPending: 5, guestApproval: true });
  });

  it("rejects bad names and a missing idempotency key", async () => {
    const host = new Browser();
    expect((await host.call(createRoom, { body: { hostName: "  " } })).status).toBe(422);
    expect((await host.call(createRoom, { body: { hostName: "a\u0000b" } })).status).toBe(422);
    expect((await host.call(createRoom, { body: { hostName: "Joy" }, key: null })).status).toBe(400);
  });

  it("replays a retried create with the same key: one room, same cookie", async () => {
    const host = new Browser();
    const key = "retry-key-0001";
    const first = await host.call<Created>(createRoom, { body: { hostName: "Joy" }, key });
    const again = new Browser(host.ip);
    const second = await again.call<Created>(createRoom, { body: { hostName: "Joy" }, key });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.data.id).toBe(first.data.id);
    expect(again.cookieFor(first.data.id)).toBe(host.cookieFor(first.data.id));
    expect(await testDb().select().from(rooms)).toHaveLength(1);
  });
});

describe("join", () => {
  it("counts the people already in on the invite page", async () => {
    const { roomId, code } = await newParty();
    await guestJoins(roomId, code, "Miguel");
    expect((await findInvite(testDb(), code))?.people).toBe(2);
  });

  it("lets a guest in, and two guests with the same name are different people", async () => {
    const { host, roomId, code } = await newParty();
    const a = await guestJoins(roomId, code, "Kuya Ben");
    const b = await guestJoins(roomId, code, "Kuya Ben");
    expect(a.res.status).toBe(201);
    expect(a.res.data.recoveryCode).toMatch(/^[0-9A-Z]{8}$/);
    const seenA = (await snap(a.guest, roomId)).data;
    const seenB = (await snap(b.guest, roomId)).data;
    expect(seenA.me.role).toBe("GUEST");
    expect(seenA.me.participantId).not.toBe(seenB.me.participantId);
    const hostView = (await snap(host, roomId)).data;
    expect(hostView.participants.map((p) => p.name)).toEqual(["Ate Joy", "Kuya Ben", "Kuya Ben"]);
  });

  it("accepts a code typed sloppily, rejects a wrong code, and replays a retried join", async () => {
    const { roomId, code } = await newParty();
    const sloppy = `${code.slice(0, 3)} - ${code.slice(3)}`.toLowerCase();
    expect((await guestJoins(roomId, sloppy)).res.status).toBe(201);
    expect((await guestJoins(roomId, "ZZZZZZ")).res.status).toBe(404);
    const guest = new Browser();
    const key = "join-retry-0001";
    const first = await guest.call<Created>(join, { params: { id: roomId }, body: { code, name: "Mia" }, key });
    const second = await new Browser(guest.ip).call<Created>(join, { params: { id: roomId }, body: { code, name: "Mia" }, key });
    expect(second.data.id).toBe(first.data.id);
    expect((await testDb().select().from(participants).where(eq(participants.displayName, "Mia")))).toHaveLength(1);
  });

  it("refuses a locked or ended party with a plain message", async () => {
    const { roomId, code } = await newParty();
    await testDb().update(rooms).set({ status: "LOCKED" }).where(eq(rooms.id, roomId));
    const locked = await guestJoins(roomId, code);
    expect(locked.res.status).toBe(403);
    expect(locked.res.error?.code).toBe("ROOM_LOCKED");
    await testDb().update(rooms).set({ status: "CLOSED" }).where(eq(rooms.id, roomId));
    expect((await guestJoins(roomId, code)).res.error?.code).toBe("ROOM_CLOSED");
  });

  it("treats an expired room as gone", async () => {
    const { host, roomId, code } = await newParty();
    await testDb().update(rooms).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(rooms.id, roomId));
    expect((await guestJoins(roomId, code)).res.status).toBe(404);
    expect((await snap(host, roomId)).status).toBe(404);
  });

  it("holds a guest back until the host lets them in when approval is on", async () => {
    const { host, roomId, code } = await newParty(new Browser(), { settings: { guestApproval: true } });
    const { guest } = await guestJoins(roomId, code, "Mia");
    const waiting = (await snap(guest, roomId)).data;
    expect(waiting.me.approval).toBe("PENDING");
    expect(waiting.participants).toEqual([]);
    const hostView = (await snap(host, roomId)).data;
    const pending = hostView.participants.find((p) => p.name === "Mia")!;
    expect(pending.approval).toBe("PENDING");
    expect((await host.call(approveGuest, { params: { id: roomId, pid: pending.id } })).status).toBe(200);
    expect((await snap(guest, roomId)).data.me.approval).toBe("APPROVED");
  });
});

describe("permissions", () => {
  it("keeps host-only endpoints away from guests", async () => {
    const { host, roomId, code } = await newParty();
    const { guest } = await guestJoins(roomId, code);
    const other = await guestJoins(roomId, code, "Mia");
    const hostView = (await snap(host, roomId)).data;
    const target = hostView.participants.find((p) => p.name === "Mia")!;
    const hostId = hostView.me.participantId;

    expect((await guest.call(regenerate, { params: { id: roomId } })).status).toBe(403);
    expect((await guest.call(removeGuest, { params: { id: roomId, pid: target.id } })).status).toBe(403);
    expect((await guest.call(approveGuest, { params: { id: roomId, pid: target.id } })).status).toBe(403);
    // Nothing changed.
    expect((await snap(other.guest, roomId)).status).toBe(200);
    expect((await testDb().select().from(rooms).where(eq(rooms.id, roomId)))[0].code).toBe(code);
    // The host cannot be removed, even by the host.
    expect((await host.call(removeGuest, { params: { id: roomId, pid: hostId } })).status).toBe(403);
  });

  it("gives a stranger and a cross-room cookie nothing", async () => {
    const a = await newParty();
    const b = await newParty();
    expect((await snap(new Browser(), a.roomId)).status).toBe(404);
    // A's host cookie presented for B's room.
    const sneaky = new Browser();
    sneaky.jar.set(`birit_r_${b.roomId}`, a.host.cookieFor(a.roomId)!);
    expect((await snap(sneaky, b.roomId)).status).toBe(404);
    expect((await sneaky.call(regenerate, { params: { id: b.roomId } })).status).toBe(404);
  });
});

describe("invite and removal", () => {
  it("regenerating rotates the code, keeps current guests in, and logs an event", async () => {
    const { host, roomId, code } = await newParty();
    const { guest } = await guestJoins(roomId, code);
    const res = await host.call<{ code: string }>(regenerate, { params: { id: roomId } });
    expect(res.status).toBe(200);
    expect(res.data.code).not.toBe(code);
    expect((await guestJoins(roomId, code, "Late")).res.status).toBe(404);
    expect((await guestJoins(roomId, res.data.code, "On time")).res.status).toBe(201);
    expect((await snap(guest, roomId)).status).toBe(200);
    const events = await testDb().select().from(roomEvents).where(eq(roomEvents.roomId, roomId));
    expect(events.map((e) => e.eventType)).toContain("room.invite_regenerated");
  });

  it("applies a retried regenerate once", async () => {
    const { host, roomId } = await newParty();
    const key = "regen-key-0001";
    const first = await host.call<{ code: string }>(regenerate, { params: { id: roomId }, key });
    const second = await host.call<{ code: string }>(regenerate, { params: { id: roomId }, key });
    expect(second.data.code).toBe(first.data.code);
  });

  it("revokes a removed guest: their cookie, their recovery code and their seat", async () => {
    const { host, roomId, code } = await newParty();
    const { guest, res } = await guestJoins(roomId, code, "Mia");
    const target = (await snap(host, roomId)).data.participants.find((p) => p.name === "Mia")!;
    expect((await host.call(removeGuest, { params: { id: roomId, pid: target.id } })).status).toBe(200);
    const after = await snap(guest, roomId);
    expect(after.status).toBe(403);
    expect(after.error?.code).toBe("REMOVED");
    expect((await new Browser().call(recover, { params: { id: roomId }, body: { code: res.data.recoveryCode } })).status).toBe(404);
    expect((await snap(host, roomId)).data.participants.map((p) => p.name)).toEqual(["Ate Joy"]);
    const events = await testDb().select().from(roomEvents).where(eq(roomEvents.roomId, roomId));
    expect(events.map((e) => e.eventType)).toContain("participant.removed");
  });

  it("refuses to reuse one idempotency key for a different person", async () => {
    const { host, roomId, code } = await newParty();
    await guestJoins(roomId, code, "Mia");
    await guestJoins(roomId, code, "Ben");
    const people = (await snap(host, roomId)).data.participants.filter((p) => p.role === "GUEST");
    const key = "shared-key-0001";
    expect((await host.call(removeGuest, { params: { id: roomId, pid: people[0].id }, key })).status).toBe(200);
    expect((await host.call(removeGuest, { params: { id: roomId, pid: people[1].id }, key })).status).toBe(422);
  });
});

describe("recovery", () => {
  it("restores a guest's identity, revokes the old cookie and rotates the code", async () => {
    const { roomId, code } = await newParty();
    const { guest, res } = await guestJoins(roomId, code, "Mia");
    const before = (await snap(guest, roomId)).data.me.participantId;

    const fresh = new Browser();
    const done = await fresh.call<Created & { role: string }>(recover, { params: { id: roomId }, body: { code: res.data.recoveryCode } });
    expect(done.status).toBe(200);
    expect(done.data.role).toBe("GUEST");
    expect((await snap(fresh, roomId)).data.me.participantId).toBe(before);
    expect((await snap(guest, roomId)).status).toBe(404);
    expect((await new Browser().call(recover, { params: { id: roomId }, body: { code: res.data.recoveryCode } })).status).toBe(404);
    expect(done.data.recoveryCode).not.toBe(res.data.recoveryCode);
    expect((await new Browser().call(recover, { params: { id: roomId }, body: { code: done.data.recoveryCode } })).status).toBe(200);
  });

  it("restores the host from the host's code, and never makes a host of a guest", async () => {
    const { host, roomId, hostCode, code } = await newParty();
    const { res } = await guestJoins(roomId, code);

    const newPhone = new Browser();
    expect((await newPhone.call<{ role: string }>(recover, { params: { id: roomId }, body: { code: hostCode.toLowerCase() } })).data.role).toBe("HOST");
    expect((await newPhone.call(regenerate, { params: { id: roomId } })).status).toBe(200);
    expect((await snap(host, roomId)).status).toBe(404);

    const guestPhone = new Browser();
    expect((await guestPhone.call<{ role: string }>(recover, { params: { id: roomId }, body: { code: res.data.recoveryCode } })).data.role).toBe("GUEST");
    expect((await guestPhone.call(regenerate, { params: { id: roomId } })).status).toBe(403);
  });

  it("will not redeem a code from another room", async () => {
    const a = await newParty();
    const b = await newParty();
    expect((await new Browser().call(recover, { params: { id: b.roomId }, body: { code: a.hostCode } })).status).toBe(404);
  });

  it("limits recovery attempts per address", async () => {
    const { roomId } = await newParty();
    const attacker = new Browser();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await attacker.call(recover, { params: { id: roomId }, body: { code: "ZZZZZZZZ" } })).status);
    expect(statuses.slice(0, 10).every((s) => s === 404)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("counts recovery tries per room, so one party's Wi-Fi doesn't spend another room's tries", async () => {
    const a = await newParty();
    const b = await newParty();
    const phone = new Browser();
    for (let i = 0; i < 10; i++) await phone.call(recover, { params: { id: a.roomId }, body: { code: "ZZZZZZZZ" } });
    expect((await phone.call(recover, { params: { id: a.roomId }, body: { code: "ZZZZZZZZ" } })).status).toBe(429);
    expect((await phone.call(recover, { params: { id: b.roomId }, body: { code: "ZZZZZZZZ" } })).status).toBe(404);
  });
});

describe("cleanup", () => {
  it("deletes a room 7 days after it expired, and not before", async () => {
    const { roomId } = await newParty();
    const day = 24 * 60 * 60 * 1000;
    await testDb().update(rooms).set({ expiresAt: new Date(Date.now() - 6 * day) }).where(eq(rooms.id, roomId));
    expect(await deleteExpiredRooms(testDb())).toBe(0);
    await testDb().update(rooms).set({ expiresAt: new Date(Date.now() - 8 * day) }).where(eq(rooms.id, roomId));
    expect(await deleteExpiredRooms(testDb())).toBe(1);
    expect(await testDb().select().from(participants)).toHaveLength(0);
  });
});

describe("presence", () => {
  it("counts a participant as connected while a stream is open, with a debounced update", async () => {
    const { host, roomId } = await newParty();
    const me = (await snap(host, roomId)).data.me.participantId;
    const updates: string[][] = [];
    const release = await hub().subscribe(roomId, me, "10.9.9.9", { onChange: () => {}, onPresence: (ids) => updates.push(ids) });
    expect(release).not.toBeNull();
    expect(hub().connectedIn(roomId)).toEqual([me]);
    expect((await snap(host, roomId)).data.presence).toBe(1);
    await new Promise((r) => setTimeout(r, 1300));
    expect(updates).toEqual([[me]]);
    release!();
    expect(hub().connectedIn(roomId)).toEqual([]);
    // Presence is not durable: it wrote no event and did not move the revision.
    const [room] = await testDb().select().from(rooms).where(eq(rooms.id, roomId));
    expect(room.revision).toBe(1);
  });
});

describe("rate limiter tiers", () => {
  it("limits each client on its own, and everyone together", () => {
    const limiter = createTieredLimiter({ limit: 2, windowMs: 60_000 }, { limit: 4, windowMs: 60_000 });
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(false);
    expect(limiter.hit("b").allowed).toBe(true);
    expect(limiter.hit("b").allowed).toBe(true);
    expect(limiter.hit("c").allowed).toBe(false);
  });

  it("keys joins on address and room, so one party's Wi-Fi does not block another", () => {
    const limiter = createTieredLimiter({ limit: 2, windowMs: 60_000 }, { limit: 100, windowMs: 60_000 });
    for (const room of ["r1", "r2"]) {
      expect(limiter.hit(`1.2.3.4:${room}`).allowed).toBe(true);
      expect(limiter.hit(`1.2.3.4:${room}`).allowed).toBe(true);
    }
    expect(limiter.hit("1.2.3.4:r1").allowed).toBe(false);
  });

  it("one address cycling room ids exhausts only its own joins, never other parties'", () => {
    const attacker = "198.51.100.77";
    const spam = () => { for (let i = 0; i < 20_000; i++) limitJoin(attacker, randomUUID()); };
    expect(spam).toThrow(/Too many joins/);
    expect(() => limitJoin("198.51.100.78", randomUUID())).not.toThrow();
  });
});
