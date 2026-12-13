import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/lib/permissions";
import { roomSettingsSchema } from "@/lib/settings";
import { requireHost } from "@/server/auth/actor";
import type { Tx } from "@/server/db/client";
import { rooms } from "@/server/db/schema";
import { getPlayback, patchPlayback } from "@/server/playback/coordinator";
import type { Applied, RoomRow } from "@/server/mutations";

/** What the Party settings sheet may change. Turn order has its own route; lock has its own routes. */
export const settingsPatchSchema = roomSettingsSchema
  .pick({ reservationsOpen: true, guestApproval: true, maxPending: true })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Nothing to change.");
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

/** Lowering songs per person never cancels songs; turning approval off leaves waiting guests waiting. */
export async function updateSettings(tx: Tx, room: RoomRow, actor: Actor, patch: SettingsPatch): Promise<Applied<SettingsPatch>> {
  requireHost(actor);
  const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => room.settings[key as keyof SettingsPatch] !== value));
  if (Object.keys(changed).length === 0) return { result: patch, event: null };
  await tx.update(rooms).set({ settings: { ...room.settings, ...changed } }).where(eq(rooms.id, room.id));
  return { result: patch, event: { type: "room.settings", payload: changed } };
}

/** Locked: nobody new can join (people already in are unaffected). Reservations are a separate switch. */
export async function setLocked(tx: Tx, room: RoomRow, actor: Actor, locked: boolean): Promise<Applied<{ locked: boolean }>> {
  requireHost(actor);
  const status = locked ? "LOCKED" : "OPEN";
  if (room.status === status) return { result: { locked }, event: null };
  await tx.update(rooms).set({ status }).where(eq(rooms.id, room.id));
  return { result: { locked }, event: { type: locked ? "room.locked" : "room.unlocked", payload: {} } };
}

/**
 * Ends the party for good: no more changes, playback stops, the stage loses its lease. Data stays readable until the
 * room expires and the usual cleanup deletes it.
 */
export async function closeRoom(tx: Tx, room: RoomRow, actor: Actor): Promise<Applied<{ closed: true }>> {
  requireHost(actor);
  await tx.update(rooms).set({ status: "CLOSED" }).where(eq(rooms.id, room.id));
  await getPlayback(tx, room.id);
  await patchPlayback(tx, room.id, { state: "IDLE", reservationId: null, breakPending: false, stageParticipantId: null, leaseExpiresAt: null, stageState: null });
  return { result: { closed: true }, event: { type: "room.closed", payload: {} } };
}
