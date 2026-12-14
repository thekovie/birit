import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { POST as createRoom } from "@/app/api/rooms/route";
import { GET as snapshot } from "@/app/api/rooms/[id]/route";
import { POST as join } from "@/app/api/rooms/[id]/join/route";
import { POST as pairing } from "@/app/api/rooms/[id]/stage/pairing/route";
import { POST as start } from "@/app/api/rooms/[id]/stage/start/route";
import { POST as pair } from "@/app/api/stage/pair/route";
import type { RoomSnapshot } from "@/lib/snapshot";
import { rooms } from "@/server/db/schema";
import { testDb } from "./db";
import { Browser } from "./http";

export type Created = { id: string; recoveryCode: string };

export async function newParty(host = new Browser(), body: Record<string, unknown> = {}) {
  const res = await host.call<Created>(createRoom, { body: { hostName: "Ate Joy", ...body } });
  expect(res.status).toBe(201);
  const [room] = await testDb().select().from(rooms).where(eq(rooms.id, res.data.id));
  return { host, roomId: res.data.id, hostCode: res.data.recoveryCode, code: room.code };
}

export async function guestJoins(roomId: string, code: string, name = "Kuya Ben", guest = new Browser()) {
  const res = await guest.call<Created>(join, { params: { id: roomId }, body: { code, name } });
  return { guest, res };
}

export const snap = (b: Browser, roomId: string) => b.call<RoomSnapshot>(snapshot, { method: "GET", params: { id: roomId }, key: null });

/** A stage screen paired with the host's code (cookie in its own jar), and, if asked, started (lease taken). */
export async function pairStage(host: Browser, roomId: string, options: { start?: boolean; stage?: Browser } = {}) {
  const stage = options.stage ?? new Browser();
  const code = (await host.call<{ code: string }>(pairing, { params: { id: roomId } })).data.code;
  const res = await stage.call<{ roomId: string }>(pair, { body: { code } });
  expect(res.status).toBe(200);
  if (options.start) expect((await stage.call(start, { params: { id: roomId } })).status).toBe(200);
  return { stage, code, res };
}
