import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { POST as createRoom } from "@/app/api/rooms/route";
import { GET as snapshot } from "@/app/api/rooms/[id]/route";
import { POST as join } from "@/app/api/rooms/[id]/join/route";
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
