import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as reserveRoute } from "@/app/api/rooms/[id]/reservations/route";
import { POST as cancelRoute } from "@/app/api/rooms/[id]/reservations/[rid]/cancel/route";
import { POST as replaceRoute } from "@/app/api/rooms/[id]/reservations/[rid]/replace/route";
import { POST as retryRoute } from "@/app/api/rooms/[id]/reservations/[rid]/retry/route";
import { POST as dropRoute } from "@/app/api/rooms/[id]/reservations/[rid]/drop/route";
import { POST as playNextRoute } from "@/app/api/rooms/[id]/reservations/[rid]/play-next/route";
import { POST as skipRoute } from "@/app/api/rooms/[id]/playback/skip/route";
import { POST as restartRoute } from "@/app/api/rooms/[id]/playback/restart/route";
import { POST as pauseRoute } from "@/app/api/rooms/[id]/playback/pause/route";
import { POST as resumeRoute } from "@/app/api/rooms/[id]/playback/resume/route";
import { POST as seekRoute } from "@/app/api/rooms/[id]/playback/seek/route";
import { POST as volumeRoute } from "@/app/api/rooms/[id]/playback/volume/route";
import { POST as muteRoute } from "@/app/api/rooms/[id]/playback/mute/route";
import { POST as unmuteRoute } from "@/app/api/rooms/[id]/playback/unmute/route";
import { POST as stageCommandRoute } from "@/app/api/rooms/[id]/stage/command/route";
import { POST as breakRoute } from "@/app/api/rooms/[id]/playback/break/route";
import { POST as resumeBreakRoute } from "@/app/api/rooms/[id]/playback/resume-break/route";
import { POST as reportRoute } from "@/app/api/rooms/[id]/stage/report/route";
import { POST as ackRoute } from "@/app/api/rooms/[id]/stage/ack/route";
import { POST as heartbeatRoute } from "@/app/api/rooms/[id]/stage/heartbeat/route";
import { POST as positionRoute } from "@/app/api/rooms/[id]/stage/position/route";
import { POST as startRoute } from "@/app/api/rooms/[id]/stage/start/route";
import { GET as stageSnapshotRoute } from "@/app/api/rooms/[id]/stage/snapshot/route";
import { karaokeVersions, playback, reservations, roomEvents, songs } from "@/server/db/schema";
import { sweepStageLeases } from "@/server/playback/sweeper";
import type { StageSnapshot } from "@/lib/snapshot";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";
import { guestJoins, newParty, pairStage, snap } from "./helpers/party";
import { sql } from "drizzle-orm";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
const vid = (n: number) => `vid${String(n).padStart(8, "0")}`;

beforeEach(async () => {
  await resetDb();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ title: "Song", author_name: "Channel" }), { status: 200 })));
});

async function party(options: { start?: boolean } = { start: true }) {
  const p = await newParty(new Browser());
  const miguel = (await guestJoins(p.roomId, p.code, "Miguel")).guest;
  const kovie = (await guestJoins(p.roomId, p.code, "Kovie")).guest;
  const { stage } = await pairStage(p.host, p.roomId, { start: options.start });
  const id = { id: p.roomId };
  const reserve = async (who: Browser, n: number, body: Record<string, unknown> = {}) => (await who.call<{ id: string }>(reserveRoute, { params: id, body: { videoId: vid(n), ...body } })).data.id;
  const state = async () => (await snap(p.host, p.roomId)).data;
  const pb = async () => (await state()).playback!;
  const status = async (rid: string) => (await db().select().from(reservations).where(eq(reservations.id, rid)))[0];
  const report = (body: Record<string, unknown>) => stage.call<{ applied: boolean; stale?: boolean }>(reportRoute, { params: id, body });
  const command = (route: Parameters<Browser["call"]>[0], rid: string, who = p.host) => who.call<{ applied: boolean }>(route, { params: id, body: { reservationId: rid } });
  /** Walk the current song to PLAYING the way the stage does. */
  const play = async () => {
    const now = await pb();
    await report({ kind: "loading", runNo: now.runNo });
    await report({ kind: "playing", runNo: now.runNo, positionS: 0, durationS: 200 });
    return now;
  };
  return { ...p, miguel, kovie, stage, id, reserve, state, pb, status, report, command, play };
}

describe("calling the next song", () => {
  it("stays idle with no stage, then calls the head when the stage starts", async () => {
    const p = await party({ start: false });
    const a = await p.reserve(p.miguel, 1);
    expect((await p.pb()).state).toBe("IDLE");
    expect((await p.pb()).stage).toBe("paired");
    expect((await p.stage.call(startRoute, { params: p.id })).status).toBe(200);
    const now = await p.pb();
    expect([now.state, now.reservationId, now.runNo, now.stage]).toEqual(["CALLED", a, 1, "connected"]);
    expect((await p.status(a)).status).toBe("CALLED");
  });

  it("calls a reservation at once when idle with a live stage, and goes back to idle when the queue is empty", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    expect((await p.pb()).reservationId).toBe(a);
    const { runNo } = await p.play();
    expect((await p.report({ kind: "ended", runNo, positionS: 200 })).data.applied).toBe(true);
    expect((await p.status(a)).status).toBe("COMPLETED");
    expect((await p.pb()).state).toBe("IDLE");
  });

  it("pins the announced next when a song is called, keeps it when someone else reserves, and re-pins when it is cancelled", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const c = await p.reserve(p.miguel, 3);
    const d = await p.reserve(p.kovie, 4);
    const pinned = async () => (await p.state()).queue.filter((q) => q.pinnedNext).map((q) => q.id);
    expect(await pinned()).toEqual([b]);
    // Fair order would put Miguel's later song after Kovie's, a new singer in front of both: the announced one stays first.
    const late = (await guestJoins(p.roomId, p.code, "Late")).guest;
    const l = await p.reserve(late, 5);
    expect(await pinned()).toEqual([b]);
    expect((await p.state()).queue.find((q) => q.id === b)!.position).toBe(1);
    expect((await p.host.call(cancelRoute, { params: { ...p.id, rid: b } })).status).toBe(200);
        // Cancelling Kovie's first song moved his later one up a round, so it is the new head.
    expect(await pinned()).toEqual([d]);
    expect((await p.state()).queue.filter((q) => [c, l].includes(q.id)).map((q) => q.pinnedNext)).toEqual([false, false]);
  });

  it("pins the first arrival while a song is playing, and a host Play next replaces the pin", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    await p.play();
    const b = await p.reserve(p.kovie, 2);
    const c = await p.reserve(p.miguel, 3);
    const pinned = async () => (await p.state()).queue.filter((q) => q.pinnedNext).map((q) => q.id);
    expect(await pinned()).toEqual([b]);
    expect((await p.host.call(playNextRoute, { params: { ...p.id, rid: c } })).status).toBe(200);
    expect(await pinned()).toEqual([c]);
  });

  it("calls the pinned song, not the head of the order, when the song ends", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    const b = await p.reserve(p.kovie, 2);
    await p.reserve(p.miguel, 3);
    await p.report({ kind: "ended", runNo, positionS: 200 });
    expect((await p.pb()).reservationId).toBe(b);
  });
});

describe("stage reports", () => {
  it("ignores a stale run number and a repeated ended", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.play();
    expect((await p.report({ kind: "ended", runNo: runNo - 1, positionS: 5 })).data).toMatchObject({ applied: false, stale: true });
    expect((await p.status(a)).status).toBe("PLAYING");
    expect((await p.report({ kind: "ended", runNo, positionS: 200 })).data.applied).toBe(true);
    const again = await p.report({ kind: "ended", runNo, positionS: 200 });
    expect(again.data.applied).toBe(false);
    expect([(await p.pb()).reservationId, (await p.status(b)).status]).toEqual([b, "CALLED"]);
  });

  it("requires a position on ended and paused, and only the lease holder may report", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    expect((await p.report({ kind: "ended", runNo })).status).toBe(422);
    expect((await p.report({ kind: "paused", runNo })).status).toBe(422);
    const unstarted = (await pairStage(p.host, p.roomId)).stage;
    // The earlier stage was replaced and the new one has not tapped Start.
    expect((await p.report({ kind: "playing", runNo })).status).toBe(403);
    expect((await unstarted.call(reportRoute, { params: p.id, body: { kind: "playing", runNo } })).status).toBe(409);
  });

  it("records player-initiated pause and resume, positions and heartbeats without events", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    const before = (await p.state()).room.revision;
    expect((await p.stage.call(positionRoute, { params: p.id, body: { runNo, positionS: 42 } })).data).toEqual({ saved: true });
    expect((await p.stage.call(heartbeatRoute, { params: p.id })).data).toEqual({ connected: true });
    expect((await p.state()).room.revision).toBe(before);
    expect((await p.pb()).positionS).toBe(42);
    await p.report({ kind: "paused", runNo, positionS: 50 });
    expect([(await p.pb()).state, (await p.pb()).positionS]).toEqual(["PAUSED", 50]);
    await p.report({ kind: "playing", runNo, positionS: 50 });
    expect((await p.pb()).state).toBe("PLAYING");
  });

  it("shows stage notices to the host only", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const { runNo } = await p.pb();
    await p.report({ kind: "needs_tap", runNo });
    expect((await p.state()).stageState).toBe("needs_tap");
    expect((await snap(p.miguel, p.roomId)).data.stageState).toBeUndefined();
    await p.report({ kind: "loading", runNo });
    await p.report({ kind: "playing", runNo, positionS: 0 });
    expect((await p.state()).stageState).toBe("ok");
    await p.report({ kind: "player_error", runNo });
    expect((await p.state()).stageState).toBe("player_error");
    expect((await p.pb()).state).toBe("PLAYING");
  });
});

describe("host commands", () => {
  it("skips one song for a double skip, and ignores a skip for a song that is not current", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    await p.reserve(p.miguel, 3);
    const first = await p.command(skipRoute, a);
    const second = await p.command(skipRoute, a);
    expect([first.data.applied, second.data.applied]).toEqual([true, false]);
    expect((await p.status(a)).status).toBe("SKIPPED");
    expect([(await p.pb()).reservationId, (await p.status(b)).status]).toEqual([b, "CALLED"]);
  });

  it("restarts with a new run number, pauses and resumes, and the stage acks the newest command only", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    expect((await p.command(restartRoute, a)).data.applied).toBe(true);
    const restarted = await p.pb();
    expect([restarted.runNo, restarted.state, restarted.positionS, restarted.reservationId]).toEqual([runNo + 1, "PLAYING", 0, a]);
    await p.report({ kind: "playing", runNo: runNo + 1, positionS: 0 });
    expect((await p.command(pauseRoute, a)).data.applied).toBe(true);
    const paused = await p.pb();
    expect(paused.state).toBe("PAUSED");
    expect((await p.command(resumeRoute, a)).data.applied).toBe(true);
    const resumed = await p.pb();
    expect(resumed.state).toBe("PLAYING");
    expect(resumed.commandId).not.toBe(paused.commandId);
    expect((await p.stage.call<{ acked: boolean }>(ackRoute, { params: p.id, body: { commandId: paused.commandId } })).data.acked).toBe(false);
    expect((await p.stage.call<{ acked: boolean }>(ackRoute, { params: p.id, body: { commandId: resumed.commandId } })).data.acked).toBe(true);
    expect((await p.pb()).ackedCommandId).toBe(resumed.commandId);
  });

  it("keeps a pause when a 'playing' report already in flight lands after it, until the stage acks the pause (#6)", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    await p.command(pauseRoute, a);
    const paused = await p.pb();
    expect((await p.report({ kind: "playing", runNo, positionS: 12 })).data.applied).toBe(false);
    expect((await p.pb()).state).toBe("PAUSED");
    await p.stage.call(ackRoute, { params: p.id, body: { commandId: paused.commandId } });
    // Once the pause is carried out, a resume from the TV itself is the player's call again.
    await p.report({ kind: "playing", runNo, positionS: 12 });
    expect((await p.pb()).state).toBe("PLAYING");
  });

  it("accepts the stage's ack for a command however old, so the host's 'not responding' clears (#4)", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    await p.play();
    await p.command(pauseRoute, a);
    await db().update(playback).set({ commandAt: new Date(Date.now() - 60_000) }).where(eq(playback.roomId, p.roomId));
    const { commandId } = await p.pb();
    expect((await p.stage.call<{ acked: boolean }>(ackRoute, { params: p.id, body: { commandId } })).data.acked).toBe(true);
    expect((await p.pb()).ackedCommandId).toBe(commandId);
  });

  it("holds a break until the current song ends, then waits; resume calls the next song", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.play();
    expect((await p.host.call<{ applied: boolean }>(breakRoute, { params: p.id })).data.applied).toBe(true);
    expect((await p.pb()).breakPending).toBe(true);
    await p.report({ kind: "ended", runNo, positionS: 200 });
    expect([(await p.pb()).state, (await p.pb()).breakPending]).toEqual(["BREAK", false]);
    await p.reserve(p.miguel, 3);
    expect((await p.pb()).state).toBe("BREAK");
    expect((await p.host.call<{ applied: boolean }>(resumeBreakRoute, { params: p.id })).data.applied).toBe(true);
    expect((await p.pb()).reservationId).toBe(b);
  });

  it("goes on break at once when idle, and a pending break can be cancelled", async () => {
    const p = await party();
    await p.host.call(breakRoute, { params: p.id });
    expect((await p.pb()).state).toBe("BREAK");
    const a = await p.reserve(p.miguel, 1);
    expect((await p.pb()).state).toBe("BREAK");
    await p.host.call(resumeBreakRoute, { params: p.id });
    expect((await p.pb()).reservationId).toBe(a);
    await p.host.call(breakRoute, { params: p.id });
    await p.host.call(resumeBreakRoute, { params: p.id });
    expect((await p.pb()).breakPending).toBe(false);
  });

  it("refuses commands from guests and the stage, and a host cookie cannot report as the stage", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    expect((await p.command(skipRoute, a, p.miguel)).status).toBe(403);
    expect((await p.command(skipRoute, a, p.stage)).status).toBe(404);
    expect((await p.host.call(breakRoute, { params: p.id })).status).toBe(200);
    expect((await p.miguel.call(breakRoute, { params: p.id })).status).toBe(403);
    p.host.jar.set(`birit_s_${p.roomId}`, p.host.cookieFor(p.roomId)!);
    const { runNo } = await p.pb();
    expect((await p.host.call(reportRoute, { params: p.id, body: { kind: "loading", runNo } })).status).toBe(404);
    expect((await p.miguel.call(reportRoute, { params: p.id, body: { kind: "loading", runNo } })).status).toBe(404);
    expect((await p.status(a)).status).toBe("CALLED");
  });
});

describe("failures", () => {
  it.each([
    [2, "The link isn't a valid video."],
    [100, "The video was removed or is private."],
    [101, "The video's owner turned off embedding."],
    [150, "The video's owner turned off embedding."],
  ])("error %i waits for a new video and calls the next song", async (code, reason) => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.play();
    expect((await p.report({ kind: "error", runNo, code })).data.applied).toBe(true);
    expect((await p.status(a)).status).toBe("NEEDS_REPLACEMENT");
    expect((await p.pb()).reservationId).toBe(b);
    const row = (await p.state()).queue.find((q) => q.id === a)!;
    expect(row.failure).toMatchObject({ code });
    // The host sees the code; the performer only a plain reason; other guests nothing.
    expect((await snap(p.miguel, p.roomId)).data.queue.find((q) => q.id === a)).toMatchObject({ failureReason: reason, altVersions: [] });
    expect((await snap(p.miguel, p.roomId)).data.queue.find((q) => q.id === a)!.failure).toBeUndefined();
    const other = (await snap(p.kovie, p.roomId)).data.queue.find((q) => q.id === a)!;
    expect([other.failure, other.failureReason, other.altVersions]).toEqual([undefined, undefined, undefined]);
  });

  it("retries code 5 and a timeout once, then waits for a new video without counting against the video", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const { runNo } = await p.pb();
    await p.report({ kind: "loading", runNo });
    expect((await p.report({ kind: "error", runNo, code: 5 })).data.applied).toBe(true);
    const retry = await p.pb();
    expect([retry.state, retry.runNo, retry.reservationId]).toEqual(["LOADING", runNo + 1, a]);
    expect((await p.report({ kind: "error", runNo, code: 5 })).data.stale).toBe(true);
    await p.report({ kind: "error", runNo: runNo + 1, code: "timeout" });
    expect((await p.status(a)).status).toBe("NEEDS_REPLACEMENT");
    expect((await p.state()).queue.find((q) => q.id === a)!.failureReason).toBeUndefined();
    expect((await snap(p.miguel, p.roomId)).data.queue.find((q) => q.id === a)!.failureReason).toBe("The video wouldn't load.");
  });

  it("holds the queue on a stage configuration problem (153): no failure, no next song, and a later playing clears it", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.pb();
    await p.report({ kind: "loading", runNo });
    expect((await p.report({ kind: "error", runNo, code: 153 })).data.applied).toBe(true);
    const s = await p.state();
    expect([(await p.status(a)).status, (await p.status(b)).status, s.stageState, s.playback!.reservationId]).toEqual(["CALLED", "PENDING", "config_error", a]);
    await p.report({ kind: "playing", runNo, positionS: 0 });
    expect((await p.state()).stageState).toBe("ok");
  });

  it("records the availability with each failure code", async () => {
    const seen: Record<string, string> = {};
    for (const [code, availability] of [[2, "UNAVAILABLE"], [100, "UNAVAILABLE"], [101, "RESTRICTED"], [150, "RESTRICTED"]] as const) {
      const p = await party();
      const a = await p.reserve(p.miguel, 1);
      await p.report({ kind: "error", runNo: (await p.pb()).runNo, code });
      seen[code] = ((await p.status(a)).failure as { availability: string }).availability;
      expect(seen[code]).toBe(availability);
    }
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const { runNo } = await p.pb();
    await p.report({ kind: "error", runNo, code: 5 });
    await p.report({ kind: "error", runNo: runNo + 1, code: 5 });
    expect(((await p.status(a)).failure as { availability: string }).availability).toBe("TEMPORARY_ERROR");
  });

  it("counts a catalog failure once per room and marks the version unavailable after two rooms", async () => {
    const [song] = await db().insert(songs).values({ title: "Tadhana", artist: "Up Dharma Down" }).returning({ id: songs.id });
    const [v1, v2] = await db()
      .insert(karaokeVersions)
      .values([
        { songId: song.id, videoId: vid(1), label: "A", status: "PUBLISHED" },
        { songId: song.id, videoId: vid(2), label: "B", status: "PUBLISHED" },
      ])
      .returning({ id: karaokeVersions.id });
    const fail = async (p: Awaited<ReturnType<typeof party>>, versionId: string) => {
      const rid = (await p.miguel.call<{ id: string }>(reserveRoute, { params: p.id, body: { versionId } })).data.id;
      const { runNo } = await p.pb();
      await p.report({ kind: "error", runNo, code: 150 });
      return rid;
    };
    const version = async () => (await db().select().from(karaokeVersions).where(eq(karaokeVersions.id, v1.id)))[0];
    const one = await party();
    const r = await fail(one, v1.id);
    expect([(await version()).failureCount, (await version()).status]).toEqual([1, "PUBLISHED"]);
    // The singer is offered the other version; replacing with it re-queues the song in its place.
    const row = (await snap(one.miguel, one.roomId)).data.queue.find((q) => q.id === r)!;
    expect(row.altVersions).toMatchObject([{ id: v2.id, videoId: vid(2) }]);
    expect((await one.miguel.call(replaceRoute, { params: { ...one.id, rid: r }, body: { versionId: v2.id } })).status).toBe(200);
    expect((await one.pb()).reservationId).toBe(r);
    // The same room failing the same video again does not count twice.
    await one.host.call(skipRoute, { params: one.id, body: { reservationId: r } });
    await fail(one, v1.id);
    expect((await version()).failureCount).toBe(1);
    const two = await party();
    await fail(two, v1.id);
    expect([(await version()).failureCount, (await version()).status]).toEqual([2, "UNAVAILABLE"]);
  });

  it("retry puts a failed song back in the queue; retry and drop are host only", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.pb();
    await p.report({ kind: "error", runNo, code: 100 });
    expect((await p.miguel.call(retryRoute, { params: { ...p.id, rid: a } })).status).toBe(403);
    expect((await p.miguel.call(dropRoute, { params: { ...p.id, rid: a } })).status).toBe(403);
    expect((await p.host.call(retryRoute, { params: { ...p.id, rid: b } })).status).toBe(409);
    expect((await p.host.call(retryRoute, { params: { ...p.id, rid: a } })).status).toBe(200);
    expect([(await p.status(a)).status, (await p.status(a)).failure]).toEqual(["PENDING", null]);
  });

  it("drop gives up a song and closes the round gap for later songs, also for ones waiting for a new video", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    await p.reserve(p.kovie, 9);
    const b = await p.reserve(p.miguel, 2);
    const c = await p.reserve(p.miguel, 3);
    // a fails; c is then waiting for a video too.
    const { runNo } = await p.pb();
    await p.report({ kind: "error", runNo, code: 100 });
    await db().update(reservations).set({ status: "NEEDS_REPLACEMENT" }).where(eq(reservations.id, c));
    const rounds = async () => Object.fromEntries(await Promise.all([a, b, c].map(async (r) => [r, (await p.status(r)).round])));
    expect(await rounds()).toEqual({ [a]: 0, [b]: 1, [c]: 2 });
    expect((await p.host.call(dropRoute, { params: { ...p.id, rid: a } })).status).toBe(200);
    expect([(await p.status(a)).status, (await p.status(b)).round, (await p.status(c)).round]).toEqual(["FAILED", 0, 1]);
  });
});

describe("cancel round fix (FU3)", () => {
  it("shifts a later song waiting for a new video along with the pending ones", async () => {
    const p = await party({ start: false });
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.miguel, 2);
    const c = await p.reserve(p.miguel, 3);
    await db().update(reservations).set({ status: "NEEDS_REPLACEMENT" }).where(eq(reservations.id, b));
    expect((await p.miguel.call(cancelRoute, { params: { ...p.id, rid: a } })).status).toBe(200);
    expect([(await p.status(b)).round, (await p.status(c)).round]).toEqual([0, 1]);
  });
});

describe("the stage lease", () => {
  const lapse = (roomId: string) => db().execute(sql`UPDATE playback SET lease_expires_at = now() - interval '1 second' WHERE room_id = ${roomId}`);
  const eventCount = async (roomId: string, type: string) => (await db().select().from(roomEvents).where(and(eq(roomEvents.roomId, roomId), eq(roomEvents.eventType, type)))).length;

  it("flags a lapsed stage once, keeps playback, and a heartbeat after that must restart", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    await p.play();
    await lapse(p.roomId);
    expect((await p.pb()).stage).toBe("disconnected");
    expect(await sweepStageLeases(db())).toBe(1);
    expect(await sweepStageLeases(db())).toBe(0);
    expect(await eventCount(p.roomId, "stage.disconnected")).toBe(1);
    const now = await p.pb();
    expect([now.state, now.reservationId, now.stage]).toEqual(["PLAYING", a, "disconnected"]);
    expect((await p.stage.call(heartbeatRoute, { params: p.id })).data).toEqual({ connected: false });
    expect((await p.stage.call(startRoute, { params: p.id })).status).toBe(200);
    expect((await p.pb()).stage).toBe("connected");
    expect((await p.stage.call(heartbeatRoute, { params: p.id })).data).toEqual({ connected: true });
    expect(await sweepStageLeases(db())).toBe(0);
  });

  it("does not call songs while the stage is gone, and Skip still moves on", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    await lapse(p.roomId);
    await p.command(skipRoute, a);
    expect([(await p.pb()).state, (await p.status(b)).status]).toEqual(["IDLE", "PENDING"]);
    await p.stage.call(startRoute, { params: p.id });
    expect((await p.pb()).reservationId).toBe(b);
  });
});

describe("snapshots", () => {
  it("hides playback from a waiting guest and gives the stage only its own shape", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    await p.reserve(p.kovie, 2);
    const s = await p.state();
    expect(s.playback).toMatchObject({ state: "CALLED", stage: "connected", runNo: 1 });
    expect(Math.abs(s.serverNow - Date.now())).toBeLessThan(5000);
    const view = (await p.stage.call<StageSnapshot>(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).data;
    expect(Object.keys(view).sort()).toEqual(["connected", "countdownS", "current", "next", "playback", "queueCount", "room", "serverNow"]);
    expect(view).toMatchObject({ current: { performerName: "Miguel" }, next: { performerName: "Kovie" }, queueCount: 1, countdownS: 5 });
    expect((await p.miguel.call(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).status).toBe(404);
    const [row] = await db().select().from(playback);
    expect(row.runNo).toBe(1);
  });
});

describe("yt controls: restart in place, seek, volume, mute", () => {
  const ackOf = (p: Awaited<ReturnType<typeof party>>, commandId: string | null) => p.stage.call(ackRoute, { params: p.id, body: { commandId } });

  it.each(["PLAYING", "PAUSED"])("restarts a song that is %s on the same reservation, playing from 0:00, queue untouched", async (from) => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.play();
    await p.report({ kind: "paused", runNo, positionS: 40 }).then(() => (from === "PLAYING" ? p.report({ kind: "playing", runNo, positionS: 40 }) : null));
    expect((await p.pb()).state).toBe(from);
    expect((await p.command(restartRoute, a)).data.applied).toBe(true);
    const now = await p.pb();
    expect([now.state, now.runNo, now.positionS, now.reservationId, now.commandKind]).toEqual(["PLAYING", runNo + 1, 0, a, "restart"]);
    expect((await p.status(b)).status).toBe("PENDING");
    expect((await p.report({ kind: "ended", runNo, positionS: 200 })).data.stale).toBe(true);
    expect((await p.pb()).reservationId).toBe(a);
  });

  it("ignores a restart for a song that is no longer current and one-shots only once per unacked command", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.play();
    expect((await p.command(restartRoute, a)).data.applied).toBe(true);
    expect((await p.command(restartRoute, a)).data.applied).toBe(false);
    expect((await p.command(seekRoute, a)).status).toBe(422);
    expect((await p.host.call<{ applied: boolean }>(seekRoute, { params: p.id, body: { reservationId: a, positionS: 30 } })).data.applied).toBe(false);
    await ackOf(p, (await p.pb()).commandId);
    expect((await p.host.call<{ applied: boolean }>(seekRoute, { params: p.id, body: { reservationId: a, positionS: 30 } })).data.applied).toBe(true);
    // A dead stage doesn't lock the host out for good.
    await db().update(playback).set({ commandAt: new Date(Date.now() - 5000) }).where(eq(playback.roomId, p.roomId));
    expect((await p.command(restartRoute, a)).data.applied).toBe(true);
    await p.report({ kind: "ended", runNo: runNo + 2, positionS: 200 });
    expect((await p.pb()).reservationId).toBe(b);
    expect((await p.command(restartRoute, a)).data.applied).toBe(false);
  });

  it("seeks within the song, keeping its state, and clamps to the duration", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    await p.play();
    const seek = (positionS: number) => p.host.call<{ applied: boolean }>(seekRoute, { params: p.id, body: { reservationId: a, positionS } });
    expect((await seek(9999)).data.applied).toBe(true);
    const now = await p.pb();
    expect([now.state, now.positionS, now.commandKind]).toEqual(["PLAYING", 199, "seek"]);
    expect((await p.miguel.call(seekRoute, { params: p.id, body: { reservationId: a, positionS: 5 } })).status).toBe(403);
    expect((await p.stage.call(seekRoute, { params: p.id, body: { reservationId: a, positionS: 5 } })).status).toBe(404);
  });

  it("sets volume and mute for the host only, shows them to the host and stage but not guests", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    expect((await p.host.call(volumeRoute, { params: p.id, body: { level: 40 } })).status).toBe(200);
    expect((await p.host.call(muteRoute, { params: p.id })).status).toBe(200);
    let pb = await p.pb();
    expect([pb.volume, pb.muted]).toEqual([40, true]);
    await p.host.call(volumeRoute, { params: p.id, body: { level: 70 } });
    pb = await p.pb();
    expect([pb.volume, pb.muted]).toEqual([70, false]);
    await p.host.call(muteRoute, { params: p.id });
    await p.host.call(unmuteRoute, { params: p.id });
    expect((await p.pb()).muted).toBe(false);
    expect((await p.host.call(volumeRoute, { params: p.id, body: { level: 101 } })).status).toBe(422);
    for (const [route, body] of [[volumeRoute, { level: 10 }], [muteRoute, {}], [unmuteRoute, {}]] as const) {
      expect((await p.miguel.call(route, { params: p.id, body })).status).toBe(403);
      expect((await p.stage.call(route, { params: p.id, body })).status).toBe(404);
    }
    const guest = (await snap(p.miguel, p.roomId)).data.playback!;
    expect([guest.volume, guest.muted, guest.commandKind, guest.buffering]).toEqual([undefined, undefined, undefined, false]);
    const staged = (await p.stage.call<StageSnapshot>(stageSnapshotRoute, { method: "GET", params: p.id, key: null })).data.playback;
    expect([staged.volume, staged.muted]).toEqual([70, false]);
  });

  it("reports buffering after a stall, and playing, paused or the end clear it", async () => {
    const p = await party();
    await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    await p.report({ kind: "buffering", runNo });
    expect((await snap(p.miguel, p.roomId)).data.playback!.buffering).toBe(true);
    await p.report({ kind: "playing", runNo, positionS: 3 });
    expect((await p.pb()).buffering).toBe(false);
  });

  it("a host pause or seek during a stall clears buffering, so phones show Paused", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    await p.report({ kind: "buffering", runNo });
    await p.command(pauseRoute, a);
    expect((await p.pb()).buffering).toBe(false);
  });

  it("adopts a pause the host did not ask for, but not one sent before the stage saw a newer command", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const { runNo } = await p.play();
    await p.report({ kind: "paused", runNo, positionS: 20 });
    expect((await p.pb()).state).toBe("PAUSED");
    await p.report({ kind: "playing", runNo, positionS: 20 });
    await p.command(pauseRoute, a);
    await p.command(resumeRoute, a);
    expect((await p.report({ kind: "paused", runNo, positionS: 25 })).data.applied).toBe(false);
    expect((await p.pb()).state).toBe("PLAYING");
  });

  it("lets the lease-holding stage send the four emergency commands, nobody else", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    await p.play();
    const send = (who: Browser, kind: string, rid = a) => who.call<{ applied: boolean }>(stageCommandRoute, { params: p.id, body: { kind, reservationId: rid } });
    expect((await send(p.miguel, "pause")).status).toBe(404);
    expect((await send(p.host, "pause")).status).toBe(404);
    expect((await send(p.stage, "seek")).status).toBe(422);
    expect((await send(p.stage, "pause")).data.applied).toBe(true);
    expect((await p.pb()).state).toBe("PAUSED");
    expect((await send(p.stage, "resume")).data.applied).toBe(true);
    expect((await send(p.stage, "restart")).data.applied).toBe(true);
    // A replaced stage (another screen took the lease) is refused.
    const { stage: other } = await pairStage(p.host, p.roomId, { start: true });
    expect((await send(p.stage, "pause")).status).toBe(403);
    expect((await send(other, "skip")).data.applied).toBe(true);
    expect((await p.status(a)).status).toBe("SKIPPED");
  });

  it("starts over at idle when the queue empties and advances once for a duplicate ended", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const { runNo } = await p.play();
    await p.report({ kind: "ended", runNo, positionS: 200 });
    expect((await p.report({ kind: "ended", runNo, positionS: 200 })).data.stale).toBe(true);
    expect([(await p.status(a)).status, (await p.pb()).reservationId]).toEqual(["COMPLETED", b]);
  });

  it("a replaced video keeps the song's place in line", async () => {
    const p = await party();
    const a = await p.reserve(p.miguel, 1);
    const b = await p.reserve(p.kovie, 2);
    const before = await p.status(a);
    await p.report({ kind: "error", runNo: (await p.pb()).runNo, code: 100 });
    expect((await p.miguel.call(replaceRoute, { params: { ...p.id, rid: a }, body: { videoId: vid(9) } })).status).toBe(200);
    const after = await p.status(a);
    expect([after.createdSeq, after.round]).toEqual([before.createdSeq, before.round]);
    expect([(await p.status(a)).status, (await p.status(b)).status, (await p.pb()).reservationId]).toEqual(["PENDING", "CALLED", b]);
    expect((await p.state()).queue.find((q) => q.id === a)!.position).toBe(1);
  });
});
