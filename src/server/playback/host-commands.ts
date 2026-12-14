import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Actor } from "@/lib/permissions";
import { ACK_WAIT_MS, type CommandKind } from "@/lib/playback";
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

/** The host, or the stage screen that holds the lease (its keyboard fallback). */
export type Commander = "host" | "stage";

const ONE_SHOT: readonly string[] = ["restart", "seek"];

/** A restart or seek the stage hasn't carried out yet; the single command slot would lose it to a second one. */
const oneShotPending = (pb: PlaybackRow) =>
  pb.commandId !== null && pb.commandId !== pb.ackedCommandId && ONE_SHOT.includes(pb.commandKind ?? "") && pb.commandAt !== null && Date.now() - pb.commandAt.getTime() < ACK_WAIT_MS;

/** A command applies only to the song the sender was looking at, and only when the player is in a state it can act on. */
async function target(tx: Tx, actor: Actor, reservationId: string, states: readonly PlaybackRow["state"][], as: Commander = "host"): Promise<PlaybackRow | null> {
  if (as === "host") requireHost(actor);
  const pb = await getPlayback(tx, actor.roomId);
  if (as === "stage" && (actor.role !== "STAGE" || actor.participantId !== pb.stageParticipantId || !pb.leaseLive)) return null;
  return pb.reservationId === reservationId && states.includes(pb.state) ? pb : null;
}

/** Ends the song for good. A second Skip for the same song finds it already gone, so it skips one song, not two. */
export async function skip(tx: Tx, actor: Actor, reservationId: string, as?: Commander): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["CALLED", "LOADING", "PLAYING", "PAUSED"], as);
  if (!pb) return none;
  await tx.update(reservations).set({ status: "SKIPPED", finishedAt: sql`now()` }).where(eq(reservations.id, reservationId));
  await endRun(tx, actor.roomId, pb, command("skip"));
  return sent("skip");
}

/** Same song, same player: the run number goes up (so reports from before are stale) and the stage seeks to 0:00 without reloading. */
export async function restart(tx: Tx, actor: Actor, reservationId: string, as?: Commander): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PLAYING", "PAUSED"], as);
  if (!pb || oneShotPending(pb)) return none;
  await patchPlayback(tx, actor.roomId, { state: "PLAYING", runNo: pb.runNo + 1, retries: 0, positionS: 0, positionAt: new Date(), buffering: false, ...command("restart") });
  return sent("restart");
}

/** Jumps to `positionS` (kept inside the song) without changing play/pause. */
export async function seek(tx: Tx, actor: Actor, reservationId: string, positionS: number): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PLAYING", "PAUSED"]);
  if (!pb || oneShotPending(pb)) return none;
  const clamped = Math.max(0, Math.min(positionS, pb.durationS === null ? positionS : pb.durationS - 1));
  await patchPlayback(tx, actor.roomId, { positionS: clamped, positionAt: new Date(), buffering: false, ...command("seek") });
  return sent("seek");
}

/** Volume and mute are room-level fields the stage reconciles to, like `state`; there is no command to acknowledge. */
export async function setVolume(tx: Tx, actor: Actor, level: number): Promise<Applied<CommandResult>> {
  requireHost(actor);
  await getPlayback(tx, actor.roomId);
  await patchPlayback(tx, actor.roomId, level > 0 ? { volume: level, muted: false } : { volume: 0 });
  return { result: { applied: true }, event: { type: "playback.volume", payload: {} } };
}

export async function setMuted(tx: Tx, actor: Actor, muted: boolean): Promise<Applied<CommandResult>> {
  requireHost(actor);
  await getPlayback(tx, actor.roomId);
  await patchPlayback(tx, actor.roomId, { muted });
  return { result: { applied: true }, event: { type: "playback.volume", payload: {} } };
}

export async function pause(tx: Tx, actor: Actor, reservationId: string, as?: Commander): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PLAYING"], as);
  if (!pb) return none;
  await patchPlayback(tx, actor.roomId, { state: "PAUSED", buffering: false, ...command("pause") });
  return sent("pause");
}

export async function resume(tx: Tx, actor: Actor, reservationId: string, as?: Commander): Promise<Applied<CommandResult>> {
  const pb = await target(tx, actor, reservationId, ["PAUSED"], as);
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
