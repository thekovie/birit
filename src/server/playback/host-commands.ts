import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Actor } from "@/lib/permissions";
import type { CommandKind } from "@/lib/playback";
import { requireHost } from "@/server/auth/actor";
import type { Tx } from "@/server/db/client";
import { reservations } from "@/server/db/schema";
import type { Applied } from "@/server/mutations";
import { callNextIfReady, endRun, getPlayback, isActive, patchPlayback, type PlaybackPatch, type PlaybackRow } from "./coordinator";

export type CommandResult = { applied: boolean };
const none: Applied<CommandResult> = { result: { applied: false }, event: null };
const sent = (kind: CommandKind): Applied<CommandResult> => ({ result: { applied: true }, event: { type: "playback.command", payload: { kind } } });

/** A new command for the stage to carry out and acknowledge. The stage acts on the state; the id only lets the host see the ack. */
const command = (kind: CommandKind): PlaybackPatch => ({ commandId: randomUUID(), commandKind: kind, commandAt: new Date() });

/** A command applies only to the song the host was looking at, and only when the player is in a state it can act on. */
async function target(tx: Tx, actor: Actor, reservationId: string, states: readonly PlaybackRow["state"][]): Promise<PlaybackRow | null> {
  requireHost(actor);
  const pb = await getPlayback(tx, actor.roomId);
  return pb.reservationId === reservationId && states.includes(pb.state) ? pb : null;
}

/** Ends the song for good. A second Skip for the same song finds it already gone, so it skips one song, not two. */
export async function skip(tx: Tx, actor: Actor, reservationId: string): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["CALLED", "LOADING", "PLAYING", "PAUSED"]);
  if (!pb) return none;
  await tx.update(reservations).set({ status: "SKIPPED", finishedAt: sql`now()` }).where(eq(reservations.id, reservationId));
  await endRun(tx, actor.roomId, pb, command("skip"));
  return sent("skip");
}

export async function restart(tx: Tx, actor: Actor, reservationId: string): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PLAYING", "PAUSED"]);
  if (!pb) return none;
  await patchPlayback(tx, actor.roomId, { state: "LOADING", runNo: pb.runNo + 1, retries: 0, positionS: 0, positionAt: new Date(), ...command("restart") });
  return sent("restart");
}

export async function pause(tx: Tx, actor: Actor, reservationId: string): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PLAYING"]);
  if (!pb) return none;
  await patchPlayback(tx, actor.roomId, { state: "PAUSED", ...command("pause") });
  return sent("pause");
}

export async function resume(tx: Tx, actor: Actor, reservationId: string): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PAUSED"]);
  if (!pb) return none;
  await patchPlayback(tx, actor.roomId, { state: "PLAYING", positionAt: new Date(), ...command("resume") });
  return sent("resume");
}

/** "Take a break": idle goes on break now; a song in progress finishes first (an announced singer is never cancelled). */
export async function takeBreak(tx: Tx, actor: Actor): Promise<Applied<CommandResult>> {
  requireHost(actor);
  const pb = await getPlayback(tx, actor.roomId);
  if (pb.state === "BREAK" || pb.breakPending) return none;
  await patchPlayback(tx, actor.roomId, isActive(pb.state) ? { breakPending: true } : { state: "BREAK" });
  return { result: { applied: true }, event: { type: "playback.break", payload: {} } };
}

/** Ends the break (or cancels one that hasn't started) and calls the next song. */
export async function resumeBreak(tx: Tx, actor: Actor): Promise<Applied<CommandResult>> {
  requireHost(actor);
  const pb = await getPlayback(tx, actor.roomId);
  if (pb.state !== "BREAK" && !pb.breakPending) return none;
  await patchPlayback(tx, actor.roomId, { breakPending: false, ...(pb.state === "BREAK" ? { state: "IDLE" as const } : {}) });
  await callNextIfReady(tx, actor.roomId);
  return { result: { applied: true }, event: { type: "playback.break_ended", payload: {} } };
}
