import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { playback, rooms } from "@/server/db/schema";
import { sweepStageLeases } from "@/server/playback/sweeper";
import { resetDb, testDb } from "./helpers/db";
import { newParty, pairStage } from "./helpers/party";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
beforeEach(() => resetDb());

const lapse = (roomId: string) => db().execute(sql`UPDATE playback SET lease_expires_at = now() - interval '1 second' WHERE room_id = ${roomId}`);
const room = async (roomId: string) => (await db().select().from(rooms).where(eq(rooms.id, roomId)))[0];
const lease = async (roomId: string) => (await db().select().from(playback).where(eq(playback.roomId, roomId)))[0].leaseExpiresAt;

describe("stage lease sweeper and dead rooms", () => {
  it.each([
    ["closed", sql`UPDATE rooms SET status = 'CLOSED' WHERE id = `],
    ["expired", sql`UPDATE rooms SET expires_at = now() - interval '1 hour' WHERE id = `],
  ])("clears the lease of a %s room without sliding its expiry or adding an event", async (_name, update) => {
    const p = await newParty();
    await pairStage(p.host, p.roomId, { start: true });
    await db().execute(sql`${update}${p.roomId}`);
    await lapse(p.roomId);
    const before = await room(p.roomId);
    expect(await sweepStageLeases(db())).toBe(0);
    const after = await room(p.roomId);
    expect(await lease(p.roomId)).toBeNull();
    expect([after.revision, after.expiresAt]).toEqual([before.revision, before.expiresAt]);
  });
});
