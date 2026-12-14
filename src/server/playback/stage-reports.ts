import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "@/lib/permissions";
import { log } from "@/lib/logger";
import { availabilityOf, PERMANENT_CODES, type FailureCode } from "@/lib/playback";
import type { Db, Tx } from "@/server/db/client";
import { playback, reservations } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import type { Applied } from "@/server/mutations";
import { callNextIfReady, endRun, failRun, getPlayback, isActive, LEASE_S, patchPlayback, type PlaybackPatch, type PlaybackRow } from "./coordinator";

const position = z.number().finite().min(0).max(100_000);
const runNo = z.number().int();

/** What the stage tells the server. `runNo` says which run it is talking about; `positionS` is required where the song stops. */
export const reportSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("loading"), runNo }),
  z.object({ kind: z.literal("buffering"), runNo }),
  z.object({ kind: z.literal("playing"), runNo, positionS: position.optional(), durationS: position.optional() }),
  z.object({ kind: z.literal("paused"), runNo, positionS: position }),
  z.object({ kind: z.literal("ended"), runNo, positionS: position }),
  z.object({ kind: z.literal("error"), runNo, code: z.union([z.number().int(), z.literal("timeout")]) }),
  z.object({ kind: z.enum(["needs_tap", "config_error", "player_error", "player_ok"]), runNo }),
]);
export type Report = z.infer<typeof reportSchema>;
export type ReportResult = { applied: boolean; stale?: boolean };

const NOTICES = { needs_tap: "needs_tap", config_error: "config_error", player_error: "player_error", player_ok: "ok" } as const;
const CATALOG = new Set<FailureCode>([100, 101, 150]);
const leaseUntil = () => sql`now() + make_interval(secs => ${LEASE_S})`;

/** The host has a command the stage hasn't acknowledged: the player is still catching up, so its state reports are not news. */
const awaitingAck = (pb: PlaybackRow) => pb.commandId !== null && pb.commandId !== pb.ackedCommandId;

const none: Applied<ReportResult> = { result: { applied: false }, event: null };
const done = (type: string): Applied<ReportResult> => ({ result: { applied: true }, event: { type, payload: {} } });

/** Only the stage that started (and still holds the lease) may drive playback. */
async function currentStage(tx: Tx, actor: Actor): Promise<PlaybackRow> {
  const pb = await getPlayback(tx, actor.roomId);
  if (pb.stageParticipantId !== actor.participantId) throw new AppError(409, "STAGE_NOT_ACTIVE", "This screen isn't the active stage. Tap Start on it first.");
  return pb;
}

/** Stage taps Start (and again on every page load): takes the lease, then calls the first song if one is waiting. */
export async function startStage(tx: Tx, actor: Actor): Promise<Applied<{ connected: true }>> {
  await getPlayback(tx, actor.roomId);
  await patchPlayback(tx, actor.roomId, { stageParticipantId: actor.participantId, leaseExpiresAt: leaseUntil(), stageState: null });
  await callNextIfReady(tx, actor.roomId);
  return { result: { connected: true }, event: { type: "stage.connected", payload: {} } };
}

/** Keeps the lease. A stage the sweeper already flagged must say so with `start`, which tells the host it is back. */
export async function heartbeat(tx: Pick<Db, "update">, actor: Actor): Promise<{ connected: boolean }> {
  const renewed = await tx
    .update(playback)
    .set({ leaseExpiresAt: leaseUntil() })
    .where(sql`${playback.roomId} = ${actor.roomId} AND ${playback.stageParticipantId} = ${actor.participantId} AND ${playback.leaseExpiresAt} IS NOT NULL`)
    .returning({ roomId: playback.roomId });
  return { connected: renewed.length > 0 };
}

/** Where the song is, for a stage that reloads. A plain guarded update: no revision, no event. */
export async function savePosition(tx: Pick<Db, "update">, actor: Actor, input: { runNo: number; positionS: number; durationS?: number }): Promise<{ saved: boolean }> {
  const saved = await tx
    .update(playback)
    .set({ positionS: input.positionS, positionAt: new Date(), ...(input.durationS === undefined ? {} : { durationS: input.durationS }) })
    .where(sql`${playback.roomId} = ${actor.roomId} AND ${playback.stageParticipantId} = ${actor.participantId} AND ${playback.runNo} = ${input.runNo} AND ${playback.state} IN ('PLAYING', 'PAUSED')`)
    .returning({ roomId: playback.roomId });
  return { saved: saved.length > 0 };
}

export async function applyReport(tx: Tx, actor: Actor, report: Report): Promise<Applied<ReportResult>> {
  const roomId = actor.roomId;
  const pb = await currentStage(tx, actor);
  if (report.runNo !== pb.runNo) return { result: { applied: false, stale: true }, event: null };
  if (report.kind in NOTICES) {
    const next = NOTICES[report.kind as keyof typeof NOTICES];
    await patchPlayback(tx, roomId, { stageState: next });
    return (pb.stageState ?? "ok") === next ? none : done("stage.notice");
  }
  if (!pb.reservationId || !isActive(pb.state)) return none;

  switch (report.kind) {
    case "loading": {
      if (pb.state !== "CALLED") return none;
      await patchPlayback(tx, roomId, { state: "LOADING", positionAt: new Date() });
      return done("playback.loading");
    }
    case "buffering": {
      if (pb.buffering || (pb.state !== "PLAYING" && pb.state !== "PAUSED")) return none;
      await patchPlayback(tx, roomId, { buffering: true });
      return done("playback.buffering");
    }
    case "playing": {
      // A "playing" sent before the stage saw the host's pause must not undo it; the stage acks the pause once it lands.
      if (pb.state === "PAUSED" && awaitingAck(pb)) return none;
      const patch: PlaybackPatch = { state: "PLAYING", stageState: "ok", positionAt: new Date(), buffering: false };
      if (report.positionS !== undefined) patch.positionS = report.positionS;
      if (report.durationS !== undefined) patch.durationS = report.durationS;
      await tx.update(reservations).set({ status: "PLAYING" }).where(eq(reservations.id, pb.reservationId));
      await patchPlayback(tx, roomId, patch);
      return pb.state === "PLAYING" && !pb.buffering && pb.stageState !== "config_error" ? none : done("playback.playing");
    }
    case "paused": {
      // A pause the host never asked for is adopted (the viewer really paused the video); one sent before the stage saw a newer command is not.
      if (pb.state === "PLAYING" && awaitingAck(pb)) return none;
      await patchPlayback(tx, roomId, { state: pb.state === "PLAYING" ? "PAUSED" : pb.state, positionS: report.positionS, positionAt: new Date(), buffering: false });
      return pb.state === "PLAYING" || pb.buffering ? done("playback.paused") : none;
    }
    case "ended": {
      // After the first `ended` the run is over (idle, or a new run number), so a repeat is stale or lands on the guard above.
      if (pb.state === "CALLED") return none;
      await tx.update(reservations).set({ status: "COMPLETED", finishedAt: sql`now()` }).where(eq(reservations.id, pb.reservationId));
      await endRun(tx, roomId, pb);
      return done("playback.ended");
    }
    case "error":
      return applyError(tx, roomId, pb, report.code);
    default:
      return none;
  }
}

/** Error table: permanent codes wait for a new video; code 5, timeouts and unknown codes get one reload; 153 is the stage's own setup, so the song stays put and the queue holds. */
async function applyError(tx: Tx, roomId: string, pb: PlaybackRow, code: FailureCode): Promise<Applied<ReportResult>> {
  if (code === 153) {
    log.warn("playback.failed", { roomId, reservationId: pb.reservationId, code, availability: availabilityOf(code), runNo: pb.runNo });
    await patchPlayback(tx, roomId, { stageState: "config_error", buffering: false });
    return done("stage.notice");
  }
  if (PERMANENT_CODES.has(code)) await failRun(tx, roomId, pb, code, CATALOG.has(code));
  else if (pb.retries < 1) await patchPlayback(tx, roomId, { state: "LOADING", runNo: pb.runNo + 1, retries: pb.retries + 1, positionS: 0, positionAt: new Date(), buffering: false });
  else await failRun(tx, roomId, pb, code, false);
  return done("playback.failed");
}

/** The stage has carried out a command. Only the newest command can be acknowledged. */
export async function acknowledge(tx: Tx, actor: Actor, commandId: string): Promise<Applied<{ acked: boolean }>> {
  const pb = await currentStage(tx, actor);
  if (pb.commandId !== commandId || pb.ackedCommandId === commandId) return { result: { acked: false }, event: null };
  await patchPlayback(tx, actor.roomId, { ackedCommandId: commandId });
  return { result: { acked: true }, event: { type: "playback.acked", payload: {} } };
}
