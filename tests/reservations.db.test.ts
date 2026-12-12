import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as reserveRoute } from "@/app/api/rooms/[id]/reservations/route";
import { POST as replaceRoute } from "@/app/api/rooms/[id]/reservations/[rid]/replace/route";
import { POST as cancelRoute } from "@/app/api/rooms/[id]/reservations/[rid]/cancel/route";
import { POST as moveRoute } from "@/app/api/rooms/[id]/reservations/[rid]/move/route";
import { POST as playNextRoute } from "@/app/api/rooms/[id]/reservations/[rid]/play-next/route";
import { POST as deferRoute } from "@/app/api/rooms/[id]/performers/[pid]/defer/route";
import { POST as resetRoute } from "@/app/api/rooms/[id]/queue/reset/route";
import { POST as modeRoute } from "@/app/api/rooms/[id]/queue/mode/route";
import { GET as songbookRoute } from "@/app/api/rooms/[id]/songbook/route";
import { POST as videoCheckRoute } from "@/app/api/rooms/[id]/video-check/route";
import { POST as approveRoute } from "@/app/api/rooms/[id]/participants/[pid]/approve/route";
import { POST as removeGuest } from "@/app/api/rooms/[id]/participants/[pid]/remove/route";
import { issueCredential } from "@/server/auth/issue";
import { catalogContributions, karaokeVersions, participants, roomEvents, reservations, rooms, songAliases, songs, videoMetadataCache } from "@/server/db/schema";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";
import { guestJoins, newParty, snap } from "./helpers/party";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
const vid = (n: number) => `vid${String(n).padStart(8, "0")}`;
type Res = { id: string; position: number | null; performerId: string };

const reserve = (who: Browser, roomId: string, body: Record<string, unknown>, key?: string) => who.call<Res>(reserveRoute, { params: { id: roomId }, body, key });
const rid = (id: string, rid: string) => ({ id, rid });
const order = async (b: Browser, roomId: string) => (await snap(b, roomId)).data.queue.map((q) => q.videoId);

/** Fetch stand-in for YouTube oEmbed: the status per call, defaulting to 200 with details. */
let oembed: { status: number; calls: string[] };
beforeEach(async () => {
  await resetDb();
  oembed = { status: 200, calls: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      oembed.calls.push(url);
      return new Response(oembed.status === 200 ? JSON.stringify({ title: "Tadhana (Karaoke)", author_name: "KaraokeChannel" }) : "{}", { status: oembed.status });
    }),
  );
});

async function party(settings: Record<string, unknown> = {}) {
  const p = await newParty(new Browser(), { settings });
  const joined = await guestJoins(p.roomId, p.code, "Miguel");
  const other = await guestJoins(p.roomId, p.code, "Kovie");
  const idOf = async (b: Browser) => (await snap(b, p.roomId)).data.me.participantId;
  return { ...p, miguel: joined.guest, kovie: other.guest, hostId: await idOf(p.host), miguelId: await idOf(joined.guest), kovieId: await idOf(other.guest) };
}

describe("reserving", () => {
  it("queues a pasted video with its oEmbed details and reports the position", async () => {
    const p = await party();
    const res = await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    expect(res.status).toBe(201);
    expect(res.data.position).toBe(1);
    const { data } = await snap(p.miguel, p.roomId);
    expect(data.queue).toHaveLength(1);
    expect(data.queue[0]).toMatchObject({ title: "Tadhana (Karaoke)", channel: "KaraokeChannel", performerName: "Miguel", isMine: true, position: 1, thumbnailUrl: `https://i.ytimg.com/vi/${vid(1)}/mqdefault.jpg` });
    expect(data.mine.map((m) => m.id)).toEqual([res.data.id]);
    expect((await snap(p.kovie, p.roomId)).data.queue[0].isMine).toBe(false);
    expect(oembed.calls[0]).toBe(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid(1)}`)}&format=json`);
  });

  it("applies a retried submit with the same key once", async () => {
    const p = await party();
    const key = "double-tap-0001";
    const first = await reserve(p.miguel, p.roomId, { videoId: vid(1) }, key);
    const second = await reserve(p.miguel, p.roomId, { videoId: vid(1) }, key);
    expect(second.data.id).toBe(first.data.id);
    expect(await db().select().from(reservations)).toHaveLength(1);
  });

  it("gives two parallel submits distinct, ordered created_seq", async () => {
    const p = await party();
    const [a, b] = await Promise.all([reserve(p.miguel, p.roomId, { videoId: vid(1) }), reserve(p.kovie, p.roomId, { videoId: vid(2) })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const seqs = (await db().select({ s: reservations.createdSeq }).from(reservations)).map((r) => r.s).sort();
    expect(seqs).toEqual([1, 2]);
    expect((await db().select().from(rooms).where(eq(rooms.id, p.roomId)))[0].seq).toBe(2);
  });

  it("warns about a duplicate video with the existing entry, unless allowed", async () => {
    const p = await party();
    const first = await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    const dup = await reserve(p.kovie, p.roomId, { videoId: vid(1) });
    expect(dup.status).toBe(409);
    expect(dup.error).toMatchObject({ code: "DUPLICATE", details: { existing: { id: first.data.id, performerName: "Miguel" } } });
    expect((await reserve(p.kovie, p.roomId, { videoId: vid(1), allowDuplicate: true })).status).toBe(201);
  });

  it("enforces who may reserve for whom, approval, and stage screens", async () => {
    const p = await party({ guestApproval: true });
    const waiting = (await guestJoins(p.roomId, p.code, "Mia")).guest;
    expect((await reserve(waiting, p.roomId, { videoId: vid(1) })).status).toBe(403);
    expect((await waiting.call(songbookRoute, { method: "GET", params: { id: p.roomId }, key: null })).status).toBe(403);
    expect((await waiting.call(videoCheckRoute, { params: { id: p.roomId }, body: { url: `youtu.be/${vid(1)}` } })).status).toBe(403);
    expect(oembed.calls).toHaveLength(0);
    expect((await snap(waiting, p.roomId)).data.queue).toEqual([]);

    // Once approved, guests may only reserve for themselves.
    const people = (await snap(p.host, p.roomId)).data.participants;
    const miguel = people.find((x) => x.name === "Miguel")!;
    const kovie = people.find((x) => x.name === "Kovie")!;
    for (const person of [miguel, kovie]) expect((await p.host.call(approveRoute, { params: { id: p.roomId, pid: person.id } })).status).toBe(200);
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(1), performerId: kovie.id })).status).toBe(403);
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(1), newPerformerName: "Lola" })).status).toBe(403);
    expect((await reserve(p.host, p.roomId, { videoId: vid(2), performerId: kovie.id })).status).toBe(201);

    const [stage] = await db().insert(participants).values({ roomId: p.roomId, displayName: "Stage", role: "STAGE" }).returning({ id: participants.id });
    const stageBrowser = new Browser();
    stageBrowser.jar.set(`birit_r_${p.roomId}`, await db().transaction((tx) => issueCredential(tx, p.roomId, stage.id, "STAGE")));
    expect((await reserve(stageBrowser, p.roomId, { videoId: vid(3) })).status).toBe(403);
    expect((await stageBrowser.call(songbookRoute, { method: "GET", params: { id: p.roomId }, key: null })).status).toBe(403);
  });

  it("refuses when the room is closed or reservations are off (host exempt), but allows a locked room", async () => {
    const p = await party();
    await db().update(rooms).set({ status: "LOCKED" }).where(eq(rooms.id, p.roomId));
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(1) })).status).toBe(201);
    await db().update(rooms).set({ settings: { ...(await db().select().from(rooms).where(eq(rooms.id, p.roomId)))[0].settings, reservationsOpen: false } }).where(eq(rooms.id, p.roomId));
    const off = await reserve(p.miguel, p.roomId, { videoId: vid(2) });
    expect([off.status, off.error?.code]).toEqual([409, "RESERVATIONS_CLOSED"]);
    expect((await reserve(p.host, p.roomId, { videoId: vid(4) })).status).toBe(201);
    await db().update(rooms).set({ status: "CLOSED" }).where(eq(rooms.id, p.roomId));
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(3) })).status).toBe(409);
  });

  it("caps waiting songs per performer, counting songs needing a replacement; the host is exempt", async () => {
    const p = await party({ maxPending: 2 });
    await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    const second = await reserve(p.miguel, p.roomId, { videoId: vid(2) });
    const over = await reserve(p.miguel, p.roomId, { videoId: vid(3) });
    expect([over.status, over.error?.code]).toEqual([409, "LIMIT_REACHED"]);
    await db().update(reservations).set({ status: "NEEDS_REPLACEMENT" }).where(eq(reservations.id, second.data.id));
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(3) })).status).toBe(409);
    for (const n of [4, 5, 6]) expect((await reserve(p.host, p.roomId, { videoId: vid(n), performerId: p.miguelId })).status).toBe(201);
  });

  it("rejects bad ids and a video oEmbed said is gone", async () => {
    const p = await party();
    expect((await reserve(p.miguel, p.roomId, { videoId: "short" })).status).toBe(422);
    expect((await reserve(p.miguel, p.roomId, { videoId: "bad id here" })).error?.code).toBe("INVALID_VIDEO");
    expect((await reserve(p.miguel, p.roomId, {})).status).toBe(422);
    oembed.status = 404;
    const gone = await reserve(p.miguel, p.roomId, { videoId: vid(9) });
    expect([gone.status, gone.error?.code]).toEqual([422, "VIDEO_BLOCKED"]);
    // Cached: the next try does not ask YouTube again, and still refuses.
    oembed.status = 200;
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(9) })).status).toBe(422);
    expect(oembed.calls).toHaveLength(1);
  });

  it("lets the host add a singer without a phone, counted in the party", async () => {
    const p = await party();
    const res = await reserve(p.host, p.roomId, { videoId: vid(1), newPerformerName: "  Lola  Remedios " });
    expect(res.status).toBe(201);
    const lola = (await db().select().from(participants).where(eq(participants.id, res.data.performerId)))[0];
    expect(lola).toMatchObject({ displayName: "Lola Remedios", role: "GUEST", hasPhone: false, approval: "APPROVED" });
    expect((await snap(p.host, p.roomId)).data.participants.map((x) => x.name)).toContain("Lola Remedios");
    expect((await reserve(p.host, p.roomId, { videoId: vid(2), newPerformerName: "a\u0000b" })).status).toBe(422);
  });

  it("keeps a contribution only for videos nobody has suggested, with no room or name", async () => {
    const p = await party();
    await reserve(p.miguel, p.roomId, { videoId: vid(1), contribute: { title: "Tadhana", artist: "Up Dharma Down" } });
    await reserve(p.kovie, p.roomId, { videoId: vid(1), allowDuplicate: true, contribute: { title: "Other" } });
    const rows = await db().select().from(catalogContributions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ videoId: vid(1), suggestedTitle: "Tadhana", suggestedArtist: "Up Dharma Down", suggestedVersion: null, status: "PENDING" });
    await db().insert(karaokeVersions).values({ videoId: vid(2), label: "Karaoke", status: "PUBLISHED" });
    await reserve(p.miguel, p.roomId, { videoId: vid(2), contribute: { title: "x" } });
    expect(await db().select().from(catalogContributions)).toHaveLength(1);
    expect((await reserve(p.miguel, p.roomId, { videoId: vid(3), contribute: { title: "x".repeat(101) } })).status).toBe(422);
  });
});

describe("queue order and rounds", () => {
  it("orders a fair rotation like the brief's example and FIFO by arrival", async () => {
    const p = await party({ maxPending: 10 });
    const rafa = (await guestJoins(p.roomId, p.code, "Rafa")).guest;
    const jd = (await guestJoins(p.roomId, p.code, "JD")).guest;
    const plan: [Browser, number][] = [[p.miguel, 1], [p.miguel, 2], [p.miguel, 3], [p.kovie, 4], [p.kovie, 5], [rafa, 6], [jd, 7]];
    for (const [who, n] of plan) await reserve(who, p.roomId, { videoId: vid(n) });
    expect(await order(p.host, p.roomId)).toEqual([1, 4, 6, 7, 2, 5, 3].map(vid));
    expect((await p.host.call(modeRoute, { params: { id: p.roomId }, body: { mode: "fifo" } })).status).toBe(200);
    expect(await order(p.host, p.roomId)).toEqual([1, 2, 3, 4, 5, 6, 7].map(vid));
    await p.host.call(modeRoute, { params: { id: p.roomId }, body: { mode: "fair" } });
    expect(await order(p.host, p.roomId)).toEqual([1, 4, 6, 7, 2, 5, 3].map(vid));
    expect((await p.miguel.call(modeRoute, { params: { id: p.roomId }, body: { mode: "fifo" } })).status).toBe(403);
  });

  it("puts a late arrival at the end of the current round", async () => {
    const p = await party();
    const a = await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    await reserve(p.miguel, p.roomId, { videoId: vid(2) });
    await reserve(p.kovie, p.roomId, { videoId: vid(3) });
    await reserve(p.kovie, p.roomId, { videoId: vid(4) });
    await db().update(reservations).set({ status: "PLAYING" }).where(eq(reservations.id, a.data.id));
    const late = (await guestJoins(p.roomId, p.code, "Late")).guest;
    await reserve(late, p.roomId, { videoId: vid(5) });
    expect((await snap(p.host, p.roomId)).data.queue.map((q) => [q.videoId, q.status])).toEqual([[vid(1), "PLAYING"], [vid(3), "PENDING"], [vid(5), "PENDING"], [vid(2), "PENDING"], [vid(4), "PENDING"]]);
  });

  it("cancelling moves that singer's later songs one round earlier; the guest can cancel only their own", async () => {
    const p = await party();
    const a = await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    await reserve(p.miguel, p.roomId, { videoId: vid(2) });
    await reserve(p.miguel, p.roomId, { videoId: vid(3) });
    await reserve(p.kovie, p.roomId, { videoId: vid(4) });
    expect((await p.kovie.call(cancelRoute, { params: rid(p.roomId, a.data.id) })).status).toBe(403);
    expect((await p.miguel.call(cancelRoute, { params: rid(p.roomId, a.data.id) })).status).toBe(200);
    const rounds = await db().select({ v: reservations.videoId, r: reservations.round, s: reservations.status }).from(reservations);
    const byVideo = Object.fromEntries(rounds.map((r) => [r.v, [r.r, r.s]]));
    expect(byVideo[vid(1)]).toEqual([0, "CANCELLED"]);
    expect(byVideo[vid(2)]).toEqual([0, "PENDING"]);
    expect(byVideo[vid(3)]).toEqual([1, "PENDING"]);
    expect(await order(p.host, p.roomId)).toEqual([2, 4, 3].map(vid));
    // Cancelling again is harmless.
    expect((await p.miguel.call(cancelRoute, { params: rid(p.roomId, a.data.id) })).status).toBe(200);
  });

  it("refuses to cancel a song that is already being sung", async () => {
    const p = await party();
    const a = await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    await db().update(reservations).set({ status: "PLAYING" }).where(eq(reservations.id, a.data.id));
    expect((await p.miguel.call(cancelRoute, { params: rid(p.roomId, a.data.id) })).error?.code).toBe("NOT_CANCELLABLE");
  });

  it("defer pushes a singer's songs one round later, only in fair mode", async () => {
    const p = await party();
    await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    await reserve(p.kovie, p.roomId, { videoId: vid(2) });
    await reserve(p.kovie, p.roomId, { videoId: vid(3) });
    expect((await p.miguel.call(deferRoute, { params: { id: p.roomId, pid: p.kovieId } })).status).toBe(403);
    expect((await p.host.call(deferRoute, { params: { id: p.roomId, pid: p.miguelId } })).data).toEqual({ deferred: 1 });
    expect(await order(p.host, p.roomId)).toEqual([2, 1, 3].map(vid));
    await p.host.call(modeRoute, { params: { id: p.roomId }, body: { mode: "fifo" } });
    const fifo = await p.host.call(deferRoute, { params: { id: p.roomId, pid: p.miguelId } });
    expect([fifo.status, fifo.error?.code]).toEqual([409, "DEFER_NEEDS_FAIR"]);
  });
});

describe("host overrides", () => {
  async function three() {
    const p = await party();
    const ids: string[] = [];
    for (const [who, n] of [[p.miguel, 1], [p.kovie, 2], [p.host, 3]] as const) ids.push((await reserve(who, p.roomId, { videoId: vid(n) })).data.id);
    return { ...p, ids };
  }

  it("moves a song up and down by freezing ranks; later arrivals sort after", async () => {
    const p = await three();
    expect((await p.miguel.call(moveRoute, { params: rid(p.roomId, p.ids[2]), body: { direction: "up" } })).status).toBe(403);
    await p.host.call(moveRoute, { params: rid(p.roomId, p.ids[2]), body: { direction: "up" } });
    expect(await order(p.host, p.roomId)).toEqual([1, 3, 2].map(vid));
    await p.host.call(moveRoute, { params: rid(p.roomId, p.ids[0]), body: { direction: "down" } });
    expect(await order(p.host, p.roomId)).toEqual([3, 1, 2].map(vid));
    await reserve(p.kovie, p.roomId, { videoId: vid(4) });
    expect(await order(p.host, p.roomId)).toEqual([3, 1, 2, 4].map(vid));
    // At the edge nothing changes.
    expect((await p.host.call<{ moved: boolean }>(moveRoute, { params: rid(p.roomId, p.ids[2]), body: { direction: "up" } })).data.moved).toBe(false);
    // Reset to rotation clears the ranks.
    await p.host.call(resetRoute, { params: { id: p.roomId } });
    expect(await order(p.host, p.roomId)).toEqual([1, 2, 3, 4].map(vid));
    expect((await p.miguel.call(resetRoute, { params: { id: p.roomId } })).status).toBe(403);
  });

  it("keeps one pinned song per room and never swaps with it", async () => {
    const p = await three();
    await p.host.call(playNextRoute, { params: rid(p.roomId, p.ids[2]) });
    expect(await order(p.host, p.roomId)).toEqual([3, 1, 2].map(vid));
    await p.host.call(playNextRoute, { params: rid(p.roomId, p.ids[1]) });
    expect(await order(p.host, p.roomId)).toEqual([2, 1, 3].map(vid));
    expect((await db().select().from(reservations).where(eq(reservations.pinnedNext, true)))).toHaveLength(1);
    // Moving the song just below the pinned one up is a no-op.
    expect((await p.host.call<{ moved: boolean }>(moveRoute, { params: rid(p.roomId, p.ids[0]), body: { direction: "up" } })).data.moved).toBe(false);
    // Cancelling the pinned song clears the pin.
    await p.kovie.call(cancelRoute, { params: rid(p.roomId, p.ids[1]) });
    expect(await db().select().from(reservations).where(eq(reservations.pinnedNext, true))).toHaveLength(0);
    expect((await p.miguel.call(playNextRoute, { params: rid(p.roomId, p.ids[2]) })).status).toBe(403);
  });

  it("switching mode clears manual ranks", async () => {
    const p = await three();
    await p.host.call(moveRoute, { params: rid(p.roomId, p.ids[2]), body: { direction: "up" } });
    await p.host.call(modeRoute, { params: { id: p.roomId }, body: { mode: "fifo" } });
    expect(await db().select().from(reservations).where(eq(reservations.roomId, p.roomId))).toSatisfy((rows: { manualRank: number | null }[]) => rows.every((r) => r.manualRank === null));
    expect((await snap(p.host, p.roomId)).data.room.settings.queueMode).toBe("fifo");
  });

  it("writes reservation and queue events with the target in the key", async () => {
    const p = await three();
    await p.host.call(playNextRoute, { params: rid(p.roomId, p.ids[1]) });
    const types = (await db().select({ t: roomEvents.eventType }).from(roomEvents).where(eq(roomEvents.roomId, p.roomId))).map((e) => e.t);
    expect(types).toContain("reservation.created");
    expect(types).toContain("queue.play_next");
    // The same key on another song is a client bug, not a replay.
    const key = "pin-key-000001";
    await p.host.call(playNextRoute, { params: rid(p.roomId, p.ids[0]), key });
    expect((await p.host.call(playNextRoute, { params: rid(p.roomId, p.ids[2]), key })).error?.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });
});

describe("replace", () => {
  it("keeps id, order keys and place; recovers a song needing a replacement", async () => {
    const p = await party();
    await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    const mid = await reserve(p.kovie, p.roomId, { videoId: vid(2) });
    await reserve(p.miguel, p.roomId, { videoId: vid(3) });
    await p.host.call(moveRoute, { params: rid(p.roomId, mid.data.id), body: { direction: "up" } });
    const before = (await db().select().from(reservations).where(eq(reservations.id, mid.data.id)))[0];
    expect((await p.miguel.call(replaceRoute, { params: rid(p.roomId, mid.data.id), body: { videoId: vid(7) } })).status).toBe(403);
    expect((await p.kovie.call(replaceRoute, { params: rid(p.roomId, mid.data.id), body: { videoId: vid(7) } })).status).toBe(200);
    const after = (await db().select().from(reservations).where(eq(reservations.id, mid.data.id)))[0];
    expect(after).toMatchObject({ id: before.id, createdSeq: before.createdSeq, round: before.round, manualRank: before.manualRank, pinnedNext: before.pinnedNext, videoId: vid(7), status: "PENDING" });
    expect(await order(p.host, p.roomId)).toEqual([2, 1, 3].map((n) => (n === 2 ? vid(7) : vid(n))));

    await db().update(reservations).set({ status: "NEEDS_REPLACEMENT", failure: { code: 150 } }).where(eq(reservations.id, mid.data.id));
    expect((await snap(p.kovie, p.roomId)).data.queue.at(-1)).toMatchObject({ id: mid.data.id, status: "NEEDS_REPLACEMENT", position: null });
    await p.kovie.call(replaceRoute, { params: rid(p.roomId, mid.data.id), body: { videoId: vid(8) } });
    const fixed = (await db().select().from(reservations).where(eq(reservations.id, mid.data.id)))[0];
    expect([fixed.status, fixed.failure, fixed.videoId]).toEqual(["PENDING", null, vid(8)]);

    await db().update(reservations).set({ status: "PLAYING" }).where(eq(reservations.id, mid.data.id));
    expect((await p.kovie.call(replaceRoute, { params: rid(p.roomId, mid.data.id), body: { videoId: vid(9) } })).error?.code).toBe("NOT_REPLACEABLE");
  });
});

describe("removing a guest", () => {
  it("cancels their waiting songs and clears a pin on them", async () => {
    const p = await party();
    const a = await reserve(p.miguel, p.roomId, { videoId: vid(1) });
    await reserve(p.miguel, p.roomId, { videoId: vid(2) });
    await reserve(p.kovie, p.roomId, { videoId: vid(3) });
    await p.host.call(playNextRoute, { params: rid(p.roomId, a.data.id) });
    expect((await p.host.call(removeGuest, { params: { id: p.roomId, pid: p.miguelId } })).status).toBe(200);
    expect(await order(p.host, p.roomId)).toEqual([vid(3)]);
    const gone = await db().select().from(reservations).where(and(eq(reservations.performerId, p.miguelId)));
    expect(gone.every((r) => r.status === "CANCELLED" && !r.pinnedNext && r.finishedAt)).toBe(true);
  });
});

describe("video check and oEmbed", () => {
  const check = (b: Browser, roomId: string, url: string) => b.call<Record<string, unknown>>(videoCheckRoute, { params: { id: roomId }, body: { url } });

  it("maps YouTube's answers: 200 details, 400/404 blocked, 401/403 warn, 5xx unknown (not cached)", async () => {
    const p = await party();
    const expected: [number, string][] = [[200, "ok"], [400, "invalid"], [404, "gone"], [401, "embed_off"], [403, "embed_off"], [500, "unknown"], [503, "unknown"]];
    for (const [i, [status, want]] of expected.entries()) {
      oembed.status = status;
      const res = await check(p.miguel, p.roomId, `https://youtu.be/${vid(i + 1)}?list=PLabc`);
      expect([status, res.status, res.data.status]).toEqual([status, 200, want]);
      expect(res.data.videoId).toBe(vid(i + 1));
    }
    expect(await db().select().from(videoMetadataCache)).toHaveLength(5);
    const ok = await check(p.miguel, p.roomId, `youtu.be/${vid(1)}`);
    expect(ok.data).toMatchObject({ title: "Tadhana (Karaoke)", channel: "KaraokeChannel", status: "ok", inCatalog: false, thumbnailUrl: `https://i.ytimg.com/vi/${vid(1)}/mqdefault.jpg` });
  });

  it("treats a timeout or network failure as unknown", async () => {
    const p = await party();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); }));
    expect((await check(p.miguel, p.roomId, `youtu.be/${vid(1)}`)).data.status).toBe("unknown");
    expect(await db().select().from(videoMetadataCache)).toHaveLength(0);
  });

  it("refetches details older than 30 days, and reports duplicates and catalog membership", async () => {
    const p = await party();
    await check(p.miguel, p.roomId, `youtu.be/${vid(1)}`);
    await db().update(videoMetadataCache).set({ fetchedAt: new Date(Date.now() - 31 * 86_400_000), title: "Old" });
    await check(p.miguel, p.roomId, `youtu.be/${vid(1)}`);
    expect(oembed.calls).toHaveLength(2);
    expect((await db().select().from(videoMetadataCache))[0].title).toBe("Tadhana (Karaoke)");

    const mine = await reserve(p.miguel, p.roomId, { videoId: vid(1), contribute: {} });
    const res = await check(p.kovie, p.roomId, `youtu.be/${vid(1)}`);
    expect(res.data).toMatchObject({ inCatalog: true, duplicateOf: { id: mine.data.id, performerName: "Miguel" } });
  });

  it("explains links it cannot use, and builds nothing from them", async () => {
    const p = await party();
    for (const [url, code] of [["https://example.com/watch?v=" + vid(1), "LINK_NOT_YOUTUBE"], ["https://youtube.com/playlist?list=PL1", "LINK_PLAYLIST_ONLY"], ["https://youtube.com/shorts/" + vid(1), "LINK_SHORTS"], ["https://youtu.be/", "LINK_MALFORMED"]] as const) {
      const res = await check(p.miguel, p.roomId, url);
      expect([res.status, res.error?.code]).toEqual([422, code]);
    }
    expect(oembed.calls).toHaveLength(0);
  });

  it("rate limits per person", async () => {
    const p = await party();
    let last = 200;
    for (let i = 0; i < 21; i++) last = (await check(p.miguel, p.roomId, `youtu.be/${vid(1)}`)).status;
    expect(last).toBe(429);
    expect((await check(p.kovie, p.roomId, `youtu.be/${vid(1)}`)).status).toBe(200);
  });
});

describe("songbook", () => {
  const search = (b: Browser, roomId: string, q = "", category = "") =>
    b.call<{ songs: { title: string; versions: { id: string; videoId: string; isDefault: boolean }[] }[]; reservedTonight: { videoId: string }[] }>(songbookRoute, {
      method: "GET",
      params: { id: roomId },
      key: null,
      query: { q, category },
    });

  async function fixtures() {
    const [tadhana] = await db().insert(songs).values({ title: "Tadhana", artist: "Up Dharma Down", categories: ["OPM", "Popular"], popularRank: 1 }).returning();
    const [hotel] = await db().insert(songs).values({ title: "Hotel California", artist: "Eagles", categories: ["English"], popularRank: 2 }).returning();
    const [hidden] = await db().insert(songs).values({ title: "Tadhana Remix", artist: "Nobody", categories: ["OPM"] }).returning();
    await db().insert(songAliases).values({ songId: hotel.id, alias: "Welcome to the Hotel" });
    await db().insert(karaokeVersions).values([
      { songId: tadhana.id, videoId: vid(1), label: "Karaoke", channel: "KC", isDefault: true, status: "PUBLISHED" },
      { songId: tadhana.id, videoId: vid(2), label: "Female key", status: "PUBLISHED" },
      { songId: tadhana.id, videoId: vid(3), label: "Broken", status: "UNAVAILABLE" },
      { songId: hotel.id, videoId: vid(4), label: "Karaoke", status: "PUBLISHED" },
      { songId: hidden.id, videoId: vid(5), label: "Karaoke", status: "PENDING" },
    ]);
  }

  it("finds songs with a typo, by artist, by alias and by prefix; PUBLISHED versions only", async () => {
    const p = await party();
    await fixtures();
    for (const [q, title] of [["tadhna", "Tadhana"], ["eagels", "Hotel California"], ["welcome to the hotel", "Hotel California"], ["hot", "Hotel California"], ["UP DHARMA", "Tadhana"]]) {
      expect((await search(p.miguel, p.roomId, q)).data.songs.map((s) => s.title)).toContain(title);
    }
    const hit = (await search(p.miguel, p.roomId, "tadhana")).data.songs;
    expect(hit.map((s) => s.title)).toEqual(["Tadhana"]);
    expect(hit[0].versions.map((v) => v.videoId)).toEqual([vid(1), vid(2)]);
    expect(hit[0].versions[0]).toMatchObject({ isDefault: true, thumbnailUrl: `https://i.ytimg.com/vi/${vid(1)}/mqdefault.jpg` });
    expect((await search(p.miguel, p.roomId, "zzzzqqqq")).data.songs).toEqual([]);
  });

  it("lists popular picks, filters by category, and shows reserved tonight only without a query", async () => {
    const p = await party();
    await fixtures();
    expect((await search(p.miguel, p.roomId)).data.songs.map((s) => s.title)).toEqual(["Tadhana", "Hotel California"]);
    expect((await search(p.miguel, p.roomId, "", "English")).data.songs.map((s) => s.title)).toEqual(["Hotel California"]);
    const first = await reserve(p.miguel, p.roomId, { versionId: (await db().select().from(karaokeVersions).where(eq(karaokeVersions.videoId, vid(1))))[0].id });
    await reserve(p.kovie, p.roomId, { videoId: vid(20) });
    await reserve(p.kovie, p.roomId, { videoId: vid(20), allowDuplicate: true });
    expect(first.status).toBe(201);
    expect((await search(p.miguel, p.roomId)).data.reservedTonight.map((r) => r.videoId)).toEqual([vid(20), vid(1)]);
    expect((await search(p.miguel, p.roomId, "tadhana")).data.reservedTonight).toEqual([]);
    expect((await snap(p.miguel, p.roomId)).data.queue[0]).toMatchObject({ title: "Tadhana", channel: "Up Dharma Down" });
    expect((await reserve(p.miguel, p.roomId, { versionId: (await db().select().from(karaokeVersions).where(eq(karaokeVersions.videoId, vid(3))))[0].id })).status).toBe(404);
  });
});
