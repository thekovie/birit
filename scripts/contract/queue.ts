// Golden contract for slice 2 (reservations, fair/FIFO queue engine, host overrides, songbook search, video-check / oEmbed).
// Spec: docs/plans/mvp.md "Slice 2" + Approach item 1, docs/brief.md s5.2, s8, s9, Songbook addendum. Table of expectations: docs/contracts/slice-2-queue.md.
// Run: timeout 300 node scripts/contract/queue.ts   (one scenario: --only R5, or a family: --only R*)
// Needs: the app dev server on :3130 against birit_contract with OEMBED_URL=http://localhost:3131/oembed, and `node scripts/contract/oembed-stub.mjs` on :3131.
// Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout.
import postgres from "postgres";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const BASE = process.env.CONTRACT_BASE_URL ?? "http://localhost:3130";
const DB_URL = process.env.CONTRACT_DATABASE_URL ?? "postgres://birit@localhost:5434/birit_contract";
const ORIGIN = new URL(BASE).origin;
const SSE_DEADLINE_MS = 15_000;
const SCENARIO_DEADLINE_MS = 60_000;
const REQUEST_DEADLINE_MS = 20_000;
const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The database is truncated at the start of every run, so it must be the dedicated one.
if (!/_contract$/.test(new URL(DB_URL).pathname.slice(1))) {
  console.error("Refusing to run: the contract database name must end in _contract.");
  process.exit(2);
}
const sql = postgres(DB_URL, { max: 3, onnotice: () => {} });

// ---------- http client ----------
type Json = any;
interface Res {
  status: number;
  json: Json;
  text: string;
  headers: Headers;
  setCookies: string[];
}
const errorLog: { where: string; status: number; text: string }[] = [];
const serverErrors: string[] = [];
const rnd = () => Math.floor(Math.random() * 250) + 1;
// Each fixture gets its own client address (X-Forwarded-For) so rate-limit buckets never bleed across scenarios.
const newIp = () => `10.${rnd()}.${rnd()}.${rnd()}`;
const key = () => `k${crypto.randomUUID().replace(/-/g, "")}`;

/** One browser: a cookie jar whose entries tests can plant, swap and drop by name. */
class Jar {
  cookies = new Map<string, string>();
  header(): string | undefined {
    return this.cookies.size ? [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") : undefined;
  }
  absorb(setCookies: string[]) {
    for (const sc of setCookies) {
      const pair = sc.split(";")[0];
      const i = pair.indexOf("=");
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
  }
  tokenFor(roomId: string): string | undefined {
    return this.cookies.get(`birit_r_${roomId}`);
  }
  clone(): Jar {
    const j = new Jar();
    j.cookies = new Map(this.cookies);
    return j;
  }
}

interface Opts {
  jar?: Jar;
  body?: unknown;
  rawBody?: string;
  origin?: string | null; // null = send none; default = the app origin on POST
  idem?: string | null; // null = send none; default = a fresh key on POST
  ip?: string;
}
async function api(method: string, path: string, o: Opts = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  const isPost = method !== "GET";
  const origin = o.origin === undefined ? (isPost ? ORIGIN : null) : o.origin;
  if (origin) headers["Origin"] = origin;
  if (isPost && o.idem !== null) headers["Idempotency-Key"] = o.idem ?? key();
  headers["X-Forwarded-For"] = o.ip ?? newIp();
  const cookie = o.jar?.header();
  if (cookie) headers["Cookie"] = cookie;
  let body: string | undefined;
  if (o.rawBody !== undefined) body = o.rawBody;
  else if (o.body !== undefined) body = JSON.stringify(o.body);
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(BASE + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(REQUEST_DEADLINE_MS) });
  const text = await r.text();
  let json: Json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const setCookies = r.headers.getSetCookie();
  o.jar?.absorb(setCookies);
  if (r.status >= 400) errorLog.push({ where: `${method} ${path}`, status: r.status, text });
  if (r.status >= 500) serverErrors.push(`${method} ${path} -> ${r.status} ${text.slice(0, 120)}`);
  return { status: r.status, json, text, headers: r.headers, setCookies };
}
const get = (path: string, o?: Opts) => api("GET", path, o);
const post = (path: string, o?: Opts) => api("POST", path, o);

// ---------- SSE ----------
interface Frame {
  id?: string;
  event: string;
  data: string;
  json?: Json;
}
interface Sse {
  status: number;
  frames: Frame[];
  ended: boolean;
  waitFor(label: string, pred: (f: Frame) => boolean): Promise<Frame>;
  close(): void;
}
async function openSse(scenario: string, roomId: string, jar: Jar | undefined, after?: number): Promise<Sse> {
  const ac = new AbortController();
  const headers: Record<string, string> = { "X-Forwarded-For": newIp() };
  const cookie = jar?.header();
  if (cookie) headers["Cookie"] = cookie;
  const opening = fetch(`${BASE}/api/rooms/${roomId}/events${after === undefined ? "" : `?after=${after}`}`, { headers, signal: ac.signal });
  const deadline = new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`[${scenario}] SSE connect timed out after ${SSE_DEADLINE_MS / 1000}s`)), SSE_DEADLINE_MS).unref());
  const res = await Promise.race([opening, deadline]);
  const sse: Sse = { status: res.status, frames: [], ended: false, waitFor: () => Promise.reject(new Error("not open")), close: () => ac.abort() };
  const waiters: (() => void)[] = [];
  const wake = () => waiters.splice(0).forEach((w) => w());
  if (res.status !== 200 || !res.body) {
    if (res.status >= 400) errorLog.push({ where: "GET events", status: res.status, text: await res.text().catch(() => "") });
    sse.ended = true;
    ac.abort();
    sse.waitFor = () => Promise.reject(new Error(`[${scenario}] stream not open (status ${res.status})`));
    return sse;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const f: Frame = { event: "message", data: "" };
          for (const line of block.split("\n")) {
            if (line.startsWith(":")) continue;
            const c = line.indexOf(":");
            const field = c < 0 ? line : line.slice(0, c);
            const val = c < 0 ? "" : line.slice(c + 1).replace(/^ /, "");
            if (field === "id") f.id = val;
            else if (field === "event") f.event = val;
            else if (field === "data") f.data += val;
          }
          try {
            f.json = JSON.parse(f.data);
          } catch {
            f.json = undefined;
          }
          sse.frames.push(f);
        }
        wake();
      }
    } catch {
      sse.ended = true;
    }
    sse.ended = true;
    wake();
  })();
  sse.waitFor = (label, pred) =>
    new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`[${scenario}] timed out after ${SSE_DEADLINE_MS / 1000}s waiting for SSE ${label}; saw: ${sse.frames.map((f) => `${f.event}:${f.json?.type ?? ""}`).join(",") || "nothing"}`)), SSE_DEADLINE_MS);
      const poll = () => {
        const hit = sse.frames.find(pred);
        if (hit) {
          clearTimeout(timer);
          resolve(hit);
        } else if (sse.ended) {
          clearTimeout(timer);
          reject(new Error(`[${scenario}] stream ended before SSE ${label}`));
        } else waiters.push(poll);
      };
      poll();
    });
  return sse;
}
/** Waiter first, then the action that causes the event: the 15 s deadline covers the whole race and the event cannot be missed. */
async function raced<T>(wait: Promise<T>, action: () => Promise<unknown>): Promise<T> {
  wait.catch(() => undefined);
  await action();
  return wait;
}
const isType = (t: string) => (f: Frame) => f.event === "change" && f.json?.type === t;

// ---------- scenario harness ----------
interface T {
  ok(cond: unknown, msg: string): void;
  eq(actual: unknown, expected: unknown, msg: string): void;
  status(res: Res, expected: number | number[] | "4xx", msg: string): void;
  envelope(res: Res, msg: string): void;
}
interface Scenario {
  id: string;
  title: string;
  run: (t: T) => Promise<void>;
}
const scenarios: Scenario[] = [];
const sc = (id: string, title: string, run: (t: T) => Promise<void>) => scenarios.push({ id, title, run });

// ---------- fixtures ----------
interface Room {
  id: string;
  code: string;
  host: Jar;
  hostRecovery: string;
}
async function mkRoom(settings?: Record<string, unknown>, hostName = "Host Ana"): Promise<Room> {
  const host = new Jar();
  const r = await post("/api/rooms", { jar: host, body: { hostName, ...(settings ? { settings } : {}) } });
  if (r.status !== 201) throw new Error(`fixture: create room failed ${r.status} ${r.text}`);
  const s = await get(`/api/rooms/${r.json.data.id}`, { jar: host });
  return { id: r.json.data.id, code: s.json.data.room.code, host, hostRecovery: r.json.data.recoveryCode };
}
interface Guest {
  jar: Jar;
  pid: string;
  recovery: string;
  token: string;
}
async function mkGuest(room: Room, name: string, code = room.code): Promise<Guest> {
  const jar = new Jar();
  const res = await post(`/api/rooms/${room.id}/join`, { jar, body: { code, name } });
  if (res.status !== 201) throw new Error(`fixture: join "${name}" failed ${res.status} ${res.text}`);
  const s = await get(`/api/rooms/${room.id}`, { jar });
  return { jar, pid: s.json.data.me.participantId, recovery: res.json.data.recoveryCode, token: jar.tokenFor(room.id)! };
}
const snap = (room: { id: string }, jar?: Jar) => get(`/api/rooms/${room.id}`, { jar });
const secretsIn = (text: string, secrets: (string | undefined)[]) => secrets.filter((s) => s && text.includes(s));
const one = async (q: Promise<Json[]>) => (await q)[0];
const count = async (q: Promise<Json[]>) => (await one(q)).n as number;
const roomCount = () => count(sql`SELECT count(*)::int AS n FROM rooms`);
const peopleCount = (id: string) => count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${id}`);
const liveInvites = (id: string) => one(sql`SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS live, count(*)::int AS total FROM invites WHERE room_id = ${id}`);
const sortKeys = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const noRoomKeys = (o: Json, acc: string[] = []): string[] => {
  if (Array.isArray(o)) o.forEach((x) => noRoomKeys(x, acc));
  else if (o && typeof o === "object")
    for (const [k, v] of Object.entries(o)) {
      acc.push(k);
      noRoomKeys(v, acc);
    }
  return acc;
};


// ---------- slice 2 helpers ----------
const OEMBED = process.env.CONTRACT_OEMBED_STUB ?? "http://localhost:3131";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
/** A fresh 11-char YouTube-shaped id that starts with `label` (labels double as order markers: "A", "B"... or stub prefixes "gone"). */
const labels = new Map<string, string>();
const vid = (label: string) => {
  let id = label;
  while (id.length < 11) id += ALNUM[Math.floor(Math.random() * ALNUM.length)];
  id = id.slice(0, 11);
  labels.set(id, label);
  return id;
};
const labelOf = (videoId: string) => labels.get(videoId) ?? videoId;
const stubHits = async (): Promise<{ url: string; format: string | null }[]> => (await fetch(`${OEMBED}/__hits`)).json();
const stubReset = () => fetch(`${OEMBED}/__reset`, { method: "POST" });

const rsvPath = (room: { id: string }) => `/api/rooms/${room.id}/reservations`;
const reserve = (room: Room, jar: Jar, body: Record<string, unknown>, o: Opts = {}) => post(rsvPath(room), { jar, body, ...o });
const reserveOk = async (t: T, room: Room, jar: Jar, label: string, extra: Record<string, unknown> = {}) => {
  const videoId = vid(label);
  const r = await reserve(room, jar, { videoId, ...extra });
  t.status(r, 201, `reserve ${label}`);
  return { id: r.json?.data?.id as string, videoId, res: r };
};
const rsvPost = (room: Room, jar: Jar, rid: string, action: string, body: unknown = {}, o: Opts = {}) => post(`${rsvPath(room)}/${rid}/${action}`, { jar, body, ...o });
const hostPost = (room: Room, path: string, body: unknown = {}, o: Opts = {}) => post(`/api/rooms/${room.id}/${path}`, { jar: room.host, body, ...o });
const dbRow = async (id: string) => one(sql`SELECT * FROM reservations WHERE id = ${id}`);
const roomRow = async (id: string) => one(sql`SELECT revision::int AS revision, seq::int AS seq, status, settings FROM rooms WHERE id = ${id}`);
const eventCount = (id: string) => count(sql`SELECT count(*)::int AS n FROM room_events WHERE room_id = ${id}`);
const setSettings = (id: string, patch: Record<string, string | number | boolean>) => sql`UPDATE rooms SET settings = settings || ${sql.json(patch)} WHERE id = ${id}`;
const setStatus = (id: string, status: string) => sql`UPDATE rooms SET status = ${status} WHERE id = ${id}`;
/** Waiting songs in play order, as their labels ("ADFGBEC"). */
const pendingOrder = async (room: Room, jar: Jar) => {
  const s = await snap(room, jar);
  return (s.json?.data?.queue ?? []).filter((q: Json) => q.status === "PENDING").map((q: Json) => labelOf(q.videoId)).join("");
};
const queueOf = async (room: Room, jar: Jar): Promise<Json[]> => (await snap(room, jar)).json?.data?.queue ?? [];
/** Insert a row the way playback would have left it (no playback exists in slice 2). */
async function seedRow(room: Room, performerId: string, requesterId: string, label: string, status: string, round = 0) {
  const [{ seq }] = await sql`UPDATE rooms SET seq = seq + 1 WHERE id = ${room.id} RETURNING seq`;
  const videoId = vid(label);
  const done = ["COMPLETED", "SKIPPED", "FAILED", "CANCELLED"].includes(status);
  const [r] = await sql`INSERT INTO reservations (room_id, requester_id, performer_id, video_id, status, title, channel, thumbnail_url, created_seq, round, finished_at)
    VALUES (${room.id}, ${requesterId}, ${performerId}, ${videoId}, ${status}, ${"Seeded " + label}, 'Seed Channel', ${"https://i.ytimg.com/vi/" + videoId + "/mqdefault.jpg"}, ${seq}, ${round}, ${done ? new Date() : null}) RETURNING id`;
  return { id: r.id as string, videoId };
}
/** A STAGE credential forged in the database, in the stage's own cookie (it never opens the guest routes: those answer 404). */
async function mkStage(room: Room): Promise<Jar> {
  const token = randomBytes(32).toString("base64url");
  const [p] = await sql`INSERT INTO participants (room_id, display_name, role, has_phone, approval) VALUES (${room.id}, 'Stage', 'STAGE', true, 'APPROVED') RETURNING id`;
  await sql`INSERT INTO credentials (hash, room_id, participant_id, type) VALUES (${sha256(token)}, ${room.id}, ${p.id}, 'STAGE')`;
  const jar = new Jar();
  jar.cookies.set(`birit_s_${room.id}`, token);
  return jar;
}

// ---------- catalog fixtures (inserted straight into birit_contract) ----------
interface Cat {
  tadhana: { songId: string; v1: string; v2: string; v3: string };
  halik: { songId: string; v1: string };
  hidden: { songId: string; v: string };
  unavailOnly: { songId: string; v: string };
  christmas: { songId: string; v: string };
}
let CAT: Cat;
const CATV = { tad1: "fxTadhana01", tad2: "fxTadhana02", tad3: "fxTadhana03", halik: "fxHalik0001", hidden: "fxHidden001", unav: "fxUnavail01", xmas: "fxPasko0001", rivermaya: "fxRiver0214" };
async function seedCatalog(): Promise<Cat> {
  try {
    if (!(await fetch(`${OEMBED}/health`, { signal: AbortSignal.timeout(5000) })).ok) throw new Error("bad health");
  } catch (e) {
    console.error(`Setup: oEmbed stub not reachable at ${OEMBED} (node scripts/contract/oembed-stub.mjs). ${(e as Error).message}`);
    process.exit(2);
  }
  await sql`TRUNCATE songs, karaoke_versions, catalog_contributions, video_metadata_cache CASCADE`;
  const song = async (title: string, artist: string, categories: string[], rank: number | null) => (await one(sql`INSERT INTO songs (title, artist, categories, popular_rank) VALUES (${title}, ${artist}, ${categories}, ${rank}) RETURNING id`)).id as string;
  const ver = async (songId: string | null, videoId: string, label: string, status: string, isDefault = false, channel: string | null = "Fixture Karaoke Channel") =>
    (await one(sql`INSERT INTO karaoke_versions (song_id, video_id, label, channel, is_default, status, source) VALUES (${songId}, ${videoId}, ${label}, ${channel}, ${isDefault}, ${status}, 'seed') RETURNING id`)).id as string;
  const tad = await song("Tadhana", "Up Dharma Down", ["popular", "opm"], 1);
  const tadhana = { songId: tad, v1: await ver(tad, CATV.tad1, "Karaoke", "PUBLISHED", true), v2: await ver(tad, CATV.tad2, "Female key", "PUBLISHED"), v3: await ver(tad, CATV.tad3, "Broken version", "UNAVAILABLE") };
  const hal = await song("Halik", "Aegis", ["opm"], 2);
  await sql`INSERT INTO song_aliases (song_id, alias) VALUES (${hal}, 'Kiss')`;
  const halik = { songId: hal, v1: await ver(hal, CATV.halik, "Karaoke", "PUBLISHED", true) };
  const riv = await song("214", "Rivermaya", ["popular", "opm"], 3);
  await ver(riv, CATV.rivermaya, "Karaoke", "PUBLISHED", true);
  const hid = await song("Hidden Gem", "Nobody Band", ["opm"], null);
  const hidden = { songId: hid, v: await ver(hid, CATV.hidden, "Awaiting moderation", "PENDING") };
  const un = await song("Withdrawn Anthem", "Gone Group", ["english"], null);
  const unavailOnly = { songId: un, v: await ver(un, CATV.unav, "Taken down", "UNAVAILABLE") };
  const xm = await song("Pasko Na Naman", "Fixture Choir", ["christmas"], null);
  const christmas = { songId: xm, v: await ver(xm, CATV.xmas, "Karaoke", "PUBLISHED", true) };
  for (let i = 1; i <= 25; i++) {
    const s = await song(`Limitsong ${String(i).padStart(2, "0")}`, "Limit Band", ["english"], null);
    await ver(s, `fxLimit${String(i).padStart(5, "0")}`, "Karaoke", "PUBLISHED", true);
  }
  return { tadhana, halik, hidden, unavailOnly, christmas };
}

const pidOf = async (room: Room, jar: Jar): Promise<string> => (await snap(room, jar)).json.data.me.participantId;

// =====================================================================
// R  POST /api/rooms/[id]/reservations (+ snapshot queue / mine)
// =====================================================================
sc("R1", "reserve (guest, pasted link): 201 {id, position, performerId}; row, snapshot queue + mine, event", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const before = await roomRow(room.id);
  const ev0 = await eventCount(room.id);
  const videoId = vid("R1");
  const r = await reserve(room, g.jar, { videoId });
  t.status(r, 201, "reserve");
  t.ok(UUID.test(r.json?.data?.id), "data.id is a uuid");
  t.eq(r.json?.data?.position, 1, "position 1 in an empty queue");
  t.eq(r.json?.data?.performerId, g.pid, "performer is the guest");
  const row = await dbRow(r.json.data.id);
  t.eq([row?.status, row?.requester_id, row?.performer_id, row?.video_id, row?.room_id], ["PENDING", g.pid, g.pid, videoId, room.id], "row PENDING, requester = performer = guest");
  t.eq(row?.title, `Fixture Karaoke ${videoId}`, "title copied from oEmbed at reserve time");
  t.eq(row?.channel, "Fixture Channel", "channel copied from oEmbed");
  t.eq(row?.thumbnail_url, `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`, "thumbnail built from the id (plan Review fixes)");
  t.ok(Number(row?.created_seq) > 0, "created_seq assigned from rooms.seq");
  const after = await roomRow(room.id);
  t.eq(after.revision - before.revision, 1, "exactly one revision bump");
  t.eq(after.seq - before.seq, 1, "rooms.seq advanced once");
  const ev = await sql`SELECT event_type FROM room_events WHERE room_id = ${room.id} ORDER BY id DESC LIMIT 1`;
  t.eq((await eventCount(room.id)) - ev0, 1, "one event emitted");
  t.ok(/^(reservation|queue)\./.test(ev[0]?.event_type ?? ""), `event type is reservation.* (got ${ev[0]?.event_type}) (plan Approach: every reservation mutation emits reservation.*)`);
  for (const [who, jar] of [["guest", g.jar], ["host", room.host]] as const) {
    const s = (await snap(room, jar)).json.data;
    t.eq(s.queue.length, 1, `${who} sees the song in queue`);
    const q = s.queue[0];
    t.eq([q.id, q.videoId, q.status, q.performerId, q.performerName, q.requesterId, q.position, q.pinnedNext], [r.json.data.id, videoId, "PENDING", g.pid, "Gus", g.pid, 1, false], `${who}: queue entry fields`);
    t.eq(q.isMine, who === "guest", `${who}: isMine`);
    t.eq(q.title, `Fixture Karaoke ${videoId}`, `${who}: title`);
    t.eq(s.mine.length, who === "guest" ? 1 : 0, `${who}: mine`);
  }
});

sc("R2", "fair rotation: brief s9.1 seven-song example plays A D F G B E C", async (t) => {
  const room = await mkRoom();
  const [mig, kov, raf, jd] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa"), await mkGuest(room, "JD")];
  for (const [g, l] of [[mig, "A"], [mig, "B"], [mig, "C"], [kov, "D"], [kov, "E"], [raf, "F"], [jd, "G"]] as const) await reserveOk(t, room, g.jar, l);
  t.eq(await pendingOrder(room, room.host), "ADFGBEC", "host view order");
  t.eq(await pendingOrder(room, jd.jar), "ADFGBEC", "guest view order");
  const q = await queueOf(room, room.host);
  t.eq(q.map((x) => x.position), [1, 2, 3, 4, 5, 6, 7], "positions 1..7");
  t.eq(q.map((x) => x.performerName).join(), "Miguel,Kovie,Rafa,JD,Miguel,Kovie,Miguel", "performers match brief expected order");
  const mine = (await snap(room, mig.jar)).json.data.mine;
  t.eq(mine.map((x: Json) => labelOf(x.videoId) + x.position).join(), "A1,B5,C7", "Miguel's `mine` carries positions 1,5,7");
});

sc("R3", "FIFO: songs play in the order reserved (brief s9.2)", async (t) => {
  const room = await mkRoom({ queueMode: "fifo" });
  const [mig, kov, raf, jd] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa"), await mkGuest(room, "JD")];
  for (const [g, l] of [[mig, "A"], [mig, "B"], [mig, "C"], [kov, "D"], [kov, "E"], [raf, "F"], [jd, "G"]] as const) await reserveOk(t, room, g.jar, l);
  t.eq(await pendingOrder(room, room.host), "ABCDEFG", "reservation order");
});

sc("R4", "mode switch is lossless both ways (fair -> fifo -> fair), also for songs added while in fifo", async (t) => {
  const room = await mkRoom();
  const [mig, kov, raf, jd] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa"), await mkGuest(room, "JD")];
  for (const [g, l] of [[mig, "A"], [mig, "B"], [mig, "C"], [kov, "D"], [kov, "E"], [raf, "F"], [jd, "G"]] as const) await reserveOk(t, room, g.jar, l);
  const rev0 = (await roomRow(room.id)).revision;
  const sw = await hostPost(room, "queue/mode", { mode: "fifo" });
  t.status(sw, 200, "switch to fifo");
  t.eq((await roomRow(room.id)).revision - rev0, 1, "switch bumps revision once");
  t.eq((await snap(room, room.host)).json.data.room.settings.queueMode, "fifo", "snapshot shows fifo");
  t.eq(await pendingOrder(room, room.host), "ABCDEFG", "fifo order");
  await reserveOk(t, room, raf.jar, "H");
  t.eq(await pendingOrder(room, room.host), "ABCDEFGH", "fifo appends H");
  t.status(await hostPost(room, "queue/mode", { mode: "fair" }), 200, "switch back to fair");
  t.eq(await pendingOrder(room, room.host), "ADFGBEHC", "fair order again, H (Rafa's 2nd) is in round 1");
  t.status(await hostPost(room, "queue/mode", { mode: "fair" }), 200, "same mode again is accepted");
  t.eq(await pendingOrder(room, room.host), "ADFGBEHC", "unchanged by a no-op switch");
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }), 200, "to fifo once more");
  t.status(await hostPost(room, "queue/mode", { mode: "fair" }), 200, "and back");
  t.eq(await pendingOrder(room, room.host), "ADFGBEHC", "round trip changes nothing");
});

sc("R5", "late arrival lands at the end of the current round (D7); no jump ahead", async (t) => {
  const room = await mkRoom();
  const [mig, kov, raf, jd] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa"), await mkGuest(room, "JD")];
  const ids: Record<string, string> = {};
  for (const [g, l] of [[mig, "A"], [mig, "B"], [mig, "C"], [kov, "D"], [kov, "E"], [raf, "F"]] as const) ids[l] = (await reserveOk(t, room, g.jar, l)).id;
  // No playback exists in slice 2: A, D, F were sung (round 0 done), B is on stage now (round 1).
  for (const l of ["A", "D", "F"]) await sql`UPDATE reservations SET status = 'COMPLETED', finished_at = now() WHERE id = ${ids[l]}`;
  await sql`UPDATE reservations SET status = 'PLAYING' WHERE id = ${ids.B}`;
  t.eq(await pendingOrder(room, room.host), "EC", "before the late arrival: E (round 1), C (round 2)");
  await reserveOk(t, room, jd.jar, "G");
  t.eq(await pendingOrder(room, room.host), "EGC", "JD's first song joins round 1 behind E, ahead of round 2 (without the floor it would jump to the front)");
  const g = await dbRow((await queueOf(room, room.host)).find((q) => labelOf(q.videoId) === "G")!.id);
  t.ok(Number(g.round) >= 1, `stored round of the late song is >= current round 1 (got ${g.round})`);
  await reserveOk(t, room, jd.jar, "H");
  t.eq(await pendingOrder(room, room.host), "EGCH", "JD's second song is round 2, behind C (created earlier)");
  const q = await queueOf(room, room.host);
  t.eq(labelOf(q[0].videoId) + q[0].status, "BPLAYING", "the song being sung stays first and untouched");
});

sc("R6", "concurrent reserves from several guests: all succeed, distinct created_seq, consistent queue", async (t) => {
  const room = await mkRoom();
  const gs = await Promise.all(["P1", "P2", "P3", "P4", "P5", "P6"].map((n) => mkGuest(room, n)));
  const results = await Promise.all(gs.map((g, i) => reserve(room, g.jar, { videoId: vid(`C${i}`) })));
  for (const r of results) t.status(r, 201, "concurrent reserve");
  const rows = await sql`SELECT created_seq::int AS s FROM reservations WHERE room_id = ${room.id} ORDER BY created_seq`;
  t.eq(rows.length, 6, "six rows");
  t.eq(new Set(rows.map((r) => r.s)).size, 6, "six distinct created_seq");
  t.eq(results.map((r) => r.json?.data?.position).sort(), [1, 2, 3, 4, 5, 6], "positions are exactly 1..6 (no two share a place)");
  t.eq((await roomRow(room.id)).seq, 6, "rooms.seq advanced by exactly 6");
  const evs = await sql`SELECT revision::int AS r FROM room_events WHERE room_id = ${room.id} ORDER BY revision`;
  t.eq(new Set(evs.map((e) => e.r)).size, evs.length, "event revisions are unique");
});

sc("R7", "concurrent reserves by one guest past maxPending: exactly maxPending succeed", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Greedy");
  const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => reserve(room, g.jar, { videoId: vid(`M${i}`) })));
  t.eq(rs.filter((r) => r.status === 201).length, 3, "exactly 3 accepted (maxPending 3)");
  t.eq(rs.filter((r) => r.status >= 400 && r.status < 500).length, 2, "the other 2 refused with a 4xx");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE performer_id = ${g.pid} AND status = 'PENDING'`), 3, "3 PENDING rows, never 4 or 5");
});

sc("R8", "idempotent double submit: same key (sequential and parallel) creates one row", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Dbl");
  const k = key();
  const videoId = vid("D1");
  const a = await reserve(room, g.jar, { videoId }, { idem: k });
  const ev = await eventCount(room.id);
  const b = await reserve(room, g.jar, { videoId }, { idem: k });
  t.status(a, 201, "first");
  t.status(b, [200, 201], "replay of the same key");
  t.eq(b.json?.data?.id, a.json?.data?.id, "same reservation id on replay");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE performer_id = ${g.pid}`), 1, "one row");
  t.eq(await eventCount(room.id), ev, "replay emits no second event");
  const k2 = key();
  const v2 = vid("D2");
  const par = await Promise.all([1, 2, 3].map(() => reserve(room, g.jar, { videoId: v2 }, { idem: k2 })));
  t.ok(par.every((r) => r.status === 200 || r.status === 201), `parallel same-key submits all succeed (${par.map((r) => r.status)})`);
  t.eq(new Set(par.map((r) => r.json?.data?.id)).size, 1, "all return the same id");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE performer_id = ${g.pid}`), 2, "exactly two rows in total");
  const c = await reserve(room, g.jar, { videoId: v2 }, { idem: key() });
  t.status(c, 409, "a NEW key for the same video is a duplicate (409), not a retry");
});

sc("R9", "duplicate video: 409 DUPLICATE with the existing entry; allowDuplicate reserves anyway", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const first = await reserveOk(t, room, a.jar, "U1");
  const rev = (await roomRow(room.id)).revision;
  const d = await reserve(room, b.jar, { videoId: first.videoId });
  t.status(d, 409, "another guest reserving the same video");
  t.envelope(d, "409 envelope");
  t.eq(d.json?.error?.code, "DUPLICATE", "code DUPLICATE");
  t.eq(d.json?.error?.details?.existing?.id, first.id, "details.existing.id is the original reservation");
  t.eq(d.json?.error?.details?.existing?.performerName, "Ann", "existing performerName");
  t.eq((await roomRow(room.id)).revision, rev, "a refused duplicate changes nothing (no revision bump)");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 1, "no second row");
  t.status(await reserve(room, a.jar, { videoId: first.videoId }), 409, "same guest reserving the same video again is also a duplicate");
  t.status(await reserve(room, b.jar, { videoId: first.videoId, allowDuplicate: true }), 201, "allowDuplicate:true proceeds");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND video_id = ${first.videoId}`), 2, "both rows exist");
  const solo = await reserveOk(t, room, a.jar, "U2");
  t.status(await rsvPost(room, a.jar, solo.id, "cancel"), 200, "cancel U2");
  t.status(await reserve(room, b.jar, { videoId: solo.videoId }), 201, "after the original is cancelled the same video is not a duplicate");
  const other = await mkRoom();
  const og = await mkGuest(other, "Oz");
  t.status(await reserve(other, og.jar, { videoId: first.videoId }), 201, "same video in another room is not a duplicate");
});

sc("R10", "maxPending: 4th refused (NEEDS_REPLACEMENT counts, cancel frees a slot); host exempt", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Limit");
  const rs = [];
  for (const l of ["L1", "L2", "L3"]) rs.push(await reserveOk(t, room, g.jar, l));
  const rev = (await roomRow(room.id)).revision;
  const over = await reserve(room, g.jar, { videoId: vid("L4") });
  t.status(over, "4xx", "4th song refused");
  t.envelope(over, "limit envelope");
  t.eq((await roomRow(room.id)).revision, rev, "refusal changes nothing");
  t.status(await rsvPost(room, g.jar, rs[0].id, "cancel"), 200, "cancel one");
  t.status(await reserve(room, g.jar, { videoId: vid("L5") }), 201, "slot freed");
  await sql`UPDATE reservations SET status = 'NEEDS_REPLACEMENT' WHERE id = ${rs[1].id}`;
  t.status(await reserve(room, g.jar, { videoId: vid("L6") }), "4xx", "NEEDS_REPLACEMENT counts toward the limit (plan Assumptions)");
  await sql`UPDATE reservations SET status = 'COMPLETED', finished_at = now() WHERE id = ${rs[2].id}`;
  t.status(await reserve(room, g.jar, { videoId: vid("L7") }), 201, "COMPLETED does not count");
  for (let i = 0; i < 5; i++) t.status(await reserve(room, room.host, { videoId: vid(`HO${i}`) }), 201, `host reserve #${i + 1} for self (no cap)`);
  await setSettings(room.id, { maxPending: 1 });
  const g2 = await mkGuest(room, "One");
  await reserveOk(t, room, g2.jar, "N1");
  t.status(await reserve(room, g2.jar, { videoId: vid("N2") }), "4xx", "maxPending 1 honoured for a guest");
  t.status(await reserve(room, room.host, { videoId: vid("HX") }), 201, "host still exempt with maxPending 1");
});

sc("R11", "reservations paused: guests refused 409, host may still reserve; resuming works", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Pause");
  await setSettings(room.id, { reservationsOpen: false });
  const rev = (await roomRow(room.id)).revision;
  const r = await reserve(room, g.jar, { videoId: vid("P1") });
  t.status(r, 409, "guest refused while paused (plan Done-when: reservations off = 409)");
  t.envelope(r, "paused envelope");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 0, "no row");
  t.eq((await roomRow(room.id)).revision, rev, "no revision bump");
  t.status(await reserve(room, room.host, { videoId: vid("P2") }), 201, "host may reserve while paused (plan Slice 2 owner-accepted extra)");
  t.status(await reserve(room, room.host, { videoId: vid("P3"), performerId: g.pid }), 201, "host may reserve for a guest while paused");
  await setSettings(room.id, { reservationsOpen: true });
  t.status(await reserve(room, g.jar, { videoId: vid("P4") }), 201, "guest can reserve again once reopened");
});

sc("R12", "room state: LOCKED allows reserve; CLOSED refuses guests and host", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "State");
  await setStatus(room.id, "LOCKED");
  t.status(await reserve(room, g.jar, { videoId: vid("S1") }), 201, "guest reserves in a LOCKED room (lock only blocks joining)");
  t.status(await reserve(room, room.host, { videoId: vid("S2") }), 201, "host reserves in a LOCKED room");
  await setStatus(room.id, "CLOSED");
  const rev = (await roomRow(room.id)).revision;
  const a = await reserve(room, g.jar, { videoId: vid("S3") });
  t.status(a, 409, "guest refused in a CLOSED room");
  t.envelope(a, "closed envelope");
  t.status(await reserve(room, room.host, { videoId: vid("S4") }), 409, "host refused in a CLOSED room");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 2, "only the 2 earlier rows");
  t.eq((await roomRow(room.id)).revision, rev, "no revision bump");
});

sc("R13", "who may reserve for whom: guest for other 403; guest for self ok; host for anyone", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const hostPid = await pidOf(room, room.host);
  const rev = (await roomRow(room.id)).revision;
  const other = await reserve(room, a.jar, { videoId: vid("O1"), performerId: b.pid });
  t.status(other, 403, "guest naming another performer");
  t.envelope(other, "403 envelope");
  t.status(await reserve(room, a.jar, { videoId: vid("O2"), performerId: hostPid }), 403, "guest naming the host");
  t.status(await reserve(room, a.jar, { videoId: vid("O3"), newPerformerName: "Phoneless" }), 403, "guest creating a phoneless singer");
  t.eq(await peopleCount(room.id), 3, "no participant created by the refused call");
  t.eq((await roomRow(room.id)).revision, rev, "refusals change nothing");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 0, "no rows");
  const self = await reserve(room, a.jar, { videoId: vid("O4"), performerId: a.pid });
  t.status(self, 201, "guest naming themself is fine");
  t.eq(self.json?.data?.performerId, a.pid, "performer is the guest");
  const forB = await reserve(room, room.host, { videoId: vid("O5"), performerId: b.pid });
  t.status(forB, 201, "host reserves for Ben");
  const row = await dbRow(forB.json.data.id);
  t.eq([row.requester_id, row.performer_id], [hostPid, b.pid], "requester = host, performer = Ben");
  const bq = (await snap(room, b.jar)).json.data;
  t.eq(bq.mine.map((q: Json) => q.id), [forB.json.data.id], "Ben sees it in `mine` (he is the performer)");
  t.eq(bq.queue.find((q: Json) => q.id === forB.json.data.id)?.isMine, true, "isMine true for the performer");
  const o = await mkRoom();
  const og = await mkGuest(o, "Elsewhere");
  t.status(await reserve(room, room.host, { videoId: vid("O6"), performerId: og.pid }), "4xx", "host naming a participant of ANOTHER room refused");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE performer_id = ${og.pid}`), 0, "nothing reserved for the other room's person");
  t.status(await reserve(room, room.host, { videoId: vid("O7"), performerId: crypto.randomUUID() }), "4xx", "unknown performer uuid refused");
  t.status(await reserve(room, room.host, { videoId: vid("O8"), performerId: "not-a-uuid" }), "4xx", "malformed performerId refused");
  await post(`/api/rooms/${room.id}/participants/${b.pid}/remove`, { jar: room.host });
  t.status(await reserve(room, room.host, { videoId: vid("O9"), performerId: b.pid }), "4xx", "host naming a REMOVED guest refused");
});

sc("R14", "not allowed to use the queue: pending guest, STAGE, removed guest, stranger, other room's cookie", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const pending = await mkGuest(room, "Waiting");
  const approved = await mkGuest(room, "Approved");
  await post(`/api/rooms/${room.id}/participants/${approved.pid}/approve`, { jar: room.host });
  const stage = await mkStage(room);
  const gone = await mkGuest(room, "Removed");
  await post(`/api/rooms/${room.id}/participants/${gone.pid}/approve`, { jar: room.host });
  await post(`/api/rooms/${room.id}/participants/${gone.pid}/remove`, { jar: room.host });
  const other = await mkRoom();
  const swapped = new Jar();
  swapped.cookies.set(`birit_r_${room.id}`, other.host.tokenFor(other.id)!);
  const stranger = new Jar();
  await stubReset();
  const base = await roomRow(room.id);
  const z2 = vid("Z2");
  for (const [who, jar, expect] of [["pending guest", pending.jar, [403]], ["STAGE", stage, [404]], ["removed guest", gone.jar, [401, 403, 404]], ["no cookie", stranger, [401, 403, 404]], ["other room's host token", swapped, [401, 403, 404]]] as const) {
    const r = await reserve(room, jar, { videoId: vid("Z1") });
    t.status(r, [...expect], `${who}: reserve`);
    t.envelope(r, `${who}: reserve envelope`);
    t.status(await get(`/api/rooms/${room.id}/songbook?q=tad`, { jar }), [...expect], `${who}: songbook`);
    t.status(await post(`/api/rooms/${room.id}/video-check`, { jar, body: { url: `https://youtu.be/${z2}` } }), [...expect], `${who}: video-check`);
  }
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 0, "no reservation was created");
  t.eq((await roomRow(room.id)).revision, base.revision, "no revision change");
  t.eq((await stubHits()).length, 0, "oEmbed was never called on behalf of a refused caller (no relay, plan Review fixes)");
  await reserveOk(t, room, approved.jar, "Z3");
  const ps = (await snap(room, pending.jar)).json.data;
  t.eq([ps.queue, ps.mine, ps.participants], [[], [], []], "pending guest snapshot: queue, mine and participants empty");
  await post(`/api/rooms/${room.id}/participants/${pending.pid}/approve`, { jar: room.host });
  t.status(await reserve(room, pending.jar, { videoId: vid("Z4") }), 201, "after approval the guest can reserve");
});

sc("R15", "phoneless singer: host only, newPerformerName creates a no-phone GUEST row; validation", async (t) => {
  const room = await mkRoom();
  const r = await reserve(room, room.host, { videoId: vid("N1"), newPerformerName: "  Lola   Nena  " });
  t.status(r, 201, "host reserves for a phoneless singer");
  const pid = r.json?.data?.performerId as string;
  const p = await one(sql`SELECT * FROM participants WHERE id = ${pid}`);
  t.eq([p?.role, p?.has_phone, p?.approval, p?.display_name, p?.removed_at], ["GUEST", false, "APPROVED", "Lola Nena", null], "GUEST row, has_phone=false, name normalised (whitespace collapsed)");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM credentials WHERE participant_id = ${pid}`), 0, "no credentials for a phoneless singer");
  const s = (await snap(room, room.host)).json.data;
  const person = s.participants.find((x: Json) => x.id === pid);
  t.eq([person?.name, person?.hasPhone, person?.role], ["Lola Nena", false, "GUEST"], "listed in participants with hasPhone=false");
  t.eq(s.queue[0].performerName, "Lola Nena", "queue shows the singer's name");
  t.eq(s.presence, 0, "phoneless singer is not counted as present");
  const r2 = await reserve(room, room.host, { videoId: vid("N2"), newPerformerName: "Lola Nena" });
  t.status(r2, 201, "duplicate names are allowed");
  t.ok(r2.json?.data?.performerId !== pid, "a second same-name singer is a new person");
  const people = await peopleCount(room.id);
  for (const [label, name] of [["empty", ""], ["blank", "   "], ["31 chars", "x".repeat(31)], ["NUL", "A\u0000B"], ["only bidi", "‮‮"]] as const) {
    t.status(await reserve(room, room.host, { videoId: vid("N4"), newPerformerName: name }), "4xx", `newPerformerName ${label} refused`);
  }
  t.eq(await peopleCount(room.id), people, "refused names created no participant");
  const bidi = await reserve(room, room.host, { videoId: vid("N5"), newPerformerName: "Ho‮st" });
  t.status(bidi, 201, "bidi override is stripped, not refused");
  t.eq((await one(sql`SELECT display_name FROM participants WHERE id = ${bidi.json.data.performerId}`)).display_name, "Host", "stored without U+202E");
  t.status(await post(`/api/rooms/${room.id}/participants/${pid}/remove`, { jar: room.host }), 200, "host removes the phoneless singer");
  t.eq((await queueOf(room, room.host)).some((q) => q.performerId === pid), false, "their songs left the queue");
});

sc("R16", "phoneless singer counts toward the 200-person cap", async (t) => {
  const room = await mkRoom();
  await sql`INSERT INTO participants (room_id, display_name, role, has_phone, approval) SELECT ${room.id}, 'Filler ' || g, 'GUEST', false, 'APPROVED' FROM generate_series(1, 199) g`;
  t.eq(await peopleCount(room.id), 200, "room holds 200 people");
  const rev = (await roomRow(room.id)).revision;
  const r = await reserve(room, room.host, { videoId: vid("F1"), newPerformerName: "One Too Many" });
  t.status(r, "4xx", "201st person refused");
  t.envelope(r, "cap envelope");
  t.eq(await peopleCount(room.id), 200, "still 200");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 0, "no reservation row");
  t.eq((await roomRow(room.id)).revision, rev, "no revision change");
});

sc("R17", "reserve input validation, CSRF and key rules", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Val");
  const rev = (await roomRow(room.id)).revision;
  const ok11 = vid("V1");
  const cases: [string, Record<string, unknown>][] = [
    ["neither videoId nor versionId", {}],
    ["both videoId and versionId", { videoId: ok11, versionId: crypto.randomUUID() }],
    ["videoId 10 chars", { videoId: "abcdefghij" }],
    ["videoId 12 chars", { videoId: "abcdefghijkl" }],
    ["videoId with slashes", { videoId: "abc/def../ij" }],
    ["videoId number", { videoId: 12345678901 }],
    ["videoId null", { videoId: null }],
    ["versionId not a uuid", { versionId: "nope" }],
    ["versionId unknown uuid", { versionId: crypto.randomUUID() }],
    ["allowDuplicate string", { videoId: ok11, allowDuplicate: "yes" }],
    ["contribute title 101 chars", { videoId: ok11, contribute: { title: "t".repeat(101) } }],
    ["contribute artist 101 chars", { videoId: ok11, contribute: { artist: "a".repeat(101) } }],
    ["contribute version 101 chars", { videoId: ok11, contribute: { version: "v".repeat(101) } }],
    ["contribute not an object", { videoId: ok11, contribute: "yes" }],
  ];
  for (const [label, body] of cases) {
    const r = await reserve(room, g.jar, body);
    t.status(r, "4xx", `${label} refused`);
    if (r.status >= 400 && r.status < 500) t.envelope(r, `${label} envelope`);
  }
  t.status(await post(rsvPath(room), { jar: g.jar, rawBody: "{nope" }), 400, "malformed JSON 400");
  t.status(await post(rsvPath(room), { jar: g.jar, rawBody: "[]" }), "4xx", "array body refused");
  t.status(await post(rsvPath(room), { jar: g.jar, rawBody: JSON.stringify({ videoId: ok11, pad: "a".repeat(9000) }) }), 413, ">8 KB body 413");
  t.status(await reserve(room, g.jar, { videoId: ok11 }, { origin: "https://evil.example" }), 403, "foreign Origin 403");
  t.status(await reserve(room, g.jar, { videoId: ok11 }, { origin: null }), 403, "missing Origin 403");
  t.status(await reserve(room, g.jar, { videoId: ok11 }, { idem: null }), "4xx", "missing Idempotency-Key refused");
  t.status(await reserve(room, g.jar, { videoId: ok11 }, { idem: "short" }), "4xx", "malformed Idempotency-Key refused");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 0, "nothing created by any refused request");
  t.eq((await roomRow(room.id)).revision, rev, "no revision change");
  t.status(await post(`/api/rooms/not-a-uuid/reservations`, { jar: g.jar, body: { videoId: ok11 } }), "4xx", "non-uuid room id refused");
  t.status(await post(`/api/rooms/${crypto.randomUUID()}/reservations`, { jar: g.jar, body: { videoId: ok11 } }), "4xx", "unknown room refused");
});

sc("R18", "video health at reserve: gone / invalid blocked, embed_off / 401 / unknown reservable (plan oEmbed map)", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Health");
  for (const [label, prefix] of [["gone (404)", "gone"], ["invalid (400)", "invalid"]] as const) {
    const id = vid(prefix);
    const r = await reserve(room, g.jar, { videoId: id });
    t.status(r, "4xx", `${label} blocked (plan Review fixes: reserve rejects cached 400/404)`);
    t.envelope(r, `${label} envelope`);
    t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE video_id = ${id}`), 0, `${label}: no row`);
  }
  t.status(await reserve(room, g.jar, { videoId: vid("embedoff") }), 201, "embed_off (403): warn but reservable (plan oEmbed map)");
  t.status(await reserve(room, g.jar, { videoId: vid("authz") }), 201, "401: reservable (plan oEmbed map: 401/403 warn)");
  const room2 = await mkRoom();
  const g2 = await mkGuest(room2, "Health2");
  const boom = vid("boom");
  const b = await reserve(room2, g2.jar, { videoId: boom });
  t.status(b, 201, "5xx from oEmbed: reservable (plan: 'the video may still play')");
  const row = await dbRow(b.json.data.id);
  t.eq(row?.title, null, "unknown metadata: title stays null, never the id or a made-up title");
  t.ok(row?.thumbnail_url?.endsWith(`/${boom}/mqdefault.jpg`), "thumbnail still built from the id");
  t.eq((await queueOf(room2, g2.jar)).find((q) => q.videoId === boom)?.title, null, "snapshot title null for unknown metadata (UI shows 'YouTube video (details unavailable)')");
  const goneId = vid("gone");
  await reserve(room2, g2.jar, { videoId: goneId });
  await stubReset();
  t.status(await reserve(room2, g2.jar, { videoId: goneId }), "4xx", "gone id still blocked on the second try");
  t.eq((await stubHits()).length, 0, "gone result is cached: oEmbed not asked again (plan: cache stores ok/invalid/gone/embed_off)");
});

// =====================================================================
// Q  snapshot shape for non-waiting rows
// =====================================================================
sc("Q1", "snapshot queue order: being sung first, then waiting in play order, then needs-new-video; positions count waiting only", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const w1 = await reserveOk(t, room, a.jar, "W1");
  const w2 = await reserveOk(t, room, b.jar, "W2");
  const sung = await seedRow(room, a.pid, a.pid, "SU", "PLAYING");
  const fail = await seedRow(room, b.pid, b.pid, "FA", "NEEDS_REPLACEMENT");
  await seedRow(room, a.pid, a.pid, "DN", "COMPLETED");
  await seedRow(room, a.pid, a.pid, "CX", "CANCELLED");
  await seedRow(room, a.pid, a.pid, "SK", "SKIPPED");
  await seedRow(room, a.pid, a.pid, "FL", "FAILED");
  const q = await queueOf(room, a.jar);
  t.eq(q.map((x) => x.status).join(), "PLAYING,PENDING,PENDING,NEEDS_REPLACEMENT", "queue has only live rows, in the documented order (spent rows never listed)");
  t.eq(q.map((x) => x.id), [sung.id, w1.id, w2.id, fail.id], "ids in that order");
  t.eq(q.map((x) => x.position), [null, 1, 2, null], "position null for the one being sung and the one needing a new video");
  const mine = (await snap(room, a.jar)).json.data.mine as Json[];
  t.eq(mine.map((x) => x.id).sort(), [sung.id, w1.id].sort(), "`mine` = queue filtered to me as performer");
});

// =====================================================================
// C  POST /api/rooms/[id]/reservations/[rid]/cancel
// =====================================================================
sc("C1", "cancel (own song): 200, CANCELLED, leaves queue, later songs of that singer move up one round; replay; second cancel refused", async (t) => {
  const room = await mkRoom();
  const [mig, kov] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie")];
  const A = await reserveOk(t, room, mig.jar, "A");
  const B = await reserveOk(t, room, mig.jar, "B");
  const C = await reserveOk(t, room, mig.jar, "C");
  await reserveOk(t, room, kov.jar, "D");
  t.eq(await pendingOrder(room, room.host), "ADBC", "before");
  const rev = (await roomRow(room.id)).revision;
  const k = key();
  const r = await rsvPost(room, mig.jar, A.id, "cancel", {}, { idem: k });
  t.status(r, 200, "cancel A");
  const row = await dbRow(A.id);
  t.eq(row.status, "CANCELLED", "row CANCELLED");
  t.ok(row.finished_at, "finished_at set");
  t.eq((await roomRow(room.id)).revision - rev, 1, "one revision bump");
  t.eq(await pendingOrder(room, room.host), "BDC", "queue after: B (round 0), D, C (round 1)");
  t.eq([(await dbRow(B.id)).round, (await dbRow(C.id)).round], [0, 1], "later rounds decremented by one (plan Review fixes: Cancel decrements round by 1)");
  t.eq((await snap(room, mig.jar)).json.data.mine.map((x: Json) => labelOf(x.videoId) + x.position).join(), "B1,C3", "mine positions");
  const ev = await eventCount(room.id);
  t.status(await rsvPost(room, mig.jar, A.id, "cancel", {}, { idem: k }), 200, "same-key replay returns 200");
  t.eq([await eventCount(room.id), (await roomRow(room.id)).revision], [ev, rev + 1], "replay: no second event or revision bump");
  t.eq([(await dbRow(B.id)).round, (await dbRow(C.id)).round], [0, 1], "replay did not decrement again");
  const again = await rsvPost(room, mig.jar, A.id, "cancel");
  t.ok(again.status === 200 || (again.status >= 400 && again.status < 500), `cancelling an already cancelled song (new key) is a no-op 200 or a 4xx, never 5xx (got ${again.status}; spec silent)`);
  t.eq([(await dbRow(B.id)).round, (await dbRow(C.id)).round], [0, 1], "refused second cancel changed no rounds");
  t.eq((await roomRow(room.id)).revision, rev + 1, "refused second cancel bumped nothing");
  // cancelling a middle song
  t.status(await rsvPost(room, mig.jar, B.id, "cancel"), 200, "cancel B");
  t.eq((await dbRow(C.id)).round, 0, "C moves up to round 0");
  t.eq(await pendingOrder(room, room.host), "CD", "C (seq 3) now ahead of D (seq 4) in round 0");
});

sc("C2", "cancel permissions and bad targets", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  for (const g of [a, b]) await post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host });
  const pending = await mkGuest(room, "Wait");
  const stage = await mkStage(room);
  const A = await reserveOk(t, room, a.jar, "A");
  const other = await mkRoom();
  const og = await mkGuest(other, "Oz");
  const O = await reserveOk(t, other, og.jar, "O");
  const rev = (await roomRow(room.id)).revision;
  for (const [who, jar, ex] of [["other guest", b.jar, [403]], ["pending guest", pending.jar, [403]], ["STAGE", stage, [404]], ["no cookie", new Jar(), [401, 403, 404]], ["other room's host", other.host, [401, 403, 404]]] as const) {
    const r = await rsvPost(room, jar, A.id, "cancel");
    t.status(r, [...ex], `${who} cannot cancel Ann's song`);
    t.envelope(r, `${who} envelope`);
  }
  t.eq([(await dbRow(A.id)).status, (await roomRow(room.id)).revision], ["PENDING", rev], "nothing changed");
  t.status(await rsvPost(room, a.jar, O.id, "cancel"), 404, "another room's reservation id via my room -> 404");
  t.status(await rsvPost(room, room.host, O.id, "cancel"), 404, "host cannot cancel another room's reservation via own room -> 404");
  t.eq((await dbRow(O.id)).status, "PENDING", "other room's song untouched");
  t.status(await rsvPost(room, a.jar, crypto.randomUUID(), "cancel"), 404, "unknown reservation id 404");
  t.status(await rsvPost(room, a.jar, "not-a-uuid", "cancel"), 404, "non-uuid reservation id 404");
  t.status(await rsvPost(room, a.jar, A.id, "cancel", {}, { origin: "https://evil.example" }), 403, "foreign Origin 403");
  t.status(await rsvPost(room, a.jar, A.id, "cancel", {}, { idem: null }), "4xx", "missing key refused");
  t.eq((await dbRow(A.id)).status, "PENDING", "still PENDING after refused attempts");
  const sung = await seedRow(room, a.pid, a.pid, "ON", "PLAYING");
  const called = await seedRow(room, a.pid, a.pid, "CL", "CALLED");
  const done = await seedRow(room, a.pid, a.pid, "DN", "COMPLETED");
  for (const [label, row] of [["PLAYING", sung], ["CALLED", called], ["COMPLETED", done]] as const) {
    t.status(await rsvPost(room, a.jar, row.id, "cancel"), "4xx", `guest cannot cancel a ${label} song`);
    t.eq((await dbRow(row.id)).status, label, `${label} row unchanged`);
  }
  const failed = await seedRow(room, a.pid, a.pid, "NR", "NEEDS_REPLACEMENT");
  t.status(await rsvPost(room, a.jar, failed.id, "cancel"), 200, "a NEEDS_REPLACEMENT song can be cancelled (frees the slot)");
  t.status(await rsvPost(room, room.host, A.id, "cancel"), 200, "host cancels any song");
  t.eq((await dbRow(A.id)).status, "CANCELLED", "host cancel recorded");
});

sc("C3", "race: two cancels of the same song decrement later rounds once; cancels of two songs decrement twice", async (t) => {
  const room = await mkRoom();
  const mig = await mkGuest(room, "Miguel");
  const [A, B, C] = [await reserveOk(t, room, mig.jar, "A"), await reserveOk(t, room, mig.jar, "B"), await reserveOk(t, room, mig.jar, "C")];
  const rs = await Promise.all([rsvPost(room, mig.jar, A.id, "cancel"), rsvPost(room, mig.jar, A.id, "cancel"), rsvPost(room, room.host, A.id, "cancel")]);
  t.ok(rs.every((r) => r.status === 200 || (r.status >= 400 && r.status < 500)), `three racing cancels of one song: 200 or 4xx, never 5xx (${rs.map((r) => r.status)})`);
  t.eq([(await dbRow(B.id)).round, (await dbRow(C.id)).round], [0, 1], "rounds decremented exactly once");
  const rs2 = await Promise.all([rsvPost(room, mig.jar, B.id, "cancel"), rsvPost(room, mig.jar, C.id, "cancel")]);
  t.eq(rs2.map((r) => r.status), [200, 200], "cancel B and C together");
  t.eq(await pendingOrder(room, room.host), "", "queue empty");
  const D = await reserveOk(t, room, mig.jar, "D");
  t.eq((await dbRow(D.id)).round, 0, "a fresh song after everything was cancelled starts at round 0");
});

// =====================================================================
// P  POST /api/rooms/[id]/reservations/[rid]/replace
// =====================================================================
sc("P1", "replace keeps id, created_seq, round, manual_rank, pinned_next and queue position; new video + metadata", async (t) => {
  const room = await mkRoom();
  const [mig, kov] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie")];
  const A = await reserveOk(t, room, mig.jar, "A");
  const B = await reserveOk(t, room, mig.jar, "B");
  await reserveOk(t, room, kov.jar, "D");
  t.eq(await pendingOrder(room, room.host), "ADB", "before");
  await sql`UPDATE reservations SET manual_rank = 7 WHERE id = ${B.id}`;
  await sql`UPDATE reservations SET pinned_next = true WHERE id = ${B.id}`;
  const before = await dbRow(B.id);
  const rev = (await roomRow(room.id)).revision;
  const nv = vid("B2");
  const k = key();
  const r = await rsvPost(room, mig.jar, B.id, "replace", { videoId: nv }, { idem: k });
  t.status(r, 200, "replace");
  const after = await dbRow(B.id);
  t.eq([after.id, after.created_seq, after.round, after.manual_rank, after.pinned_next, after.status, after.performer_id, after.requester_id], [before.id, before.created_seq, before.round, 7, true, "PENDING", before.performer_id, before.requester_id], "identity, order keys and status kept (brief s8: replacing retains identity and priority)");
  t.eq([after.video_id, after.title, after.thumbnail_url], [nv, `Fixture Karaoke ${nv}`, `https://i.ytimg.com/vi/${nv}/mqdefault.jpg`], "video and metadata updated");
  t.eq((await roomRow(room.id)).revision - rev, 1, "one revision bump");
  await sql`UPDATE reservations SET manual_rank = NULL, pinned_next = false WHERE id = ${B.id}`;
  t.eq(await pendingOrder(room, room.host), "ADB2", "position unchanged after replace (B2 = the new video, still third)");
  t.status(await rsvPost(room, mig.jar, B.id, "replace", { videoId: nv }, { idem: k }), 200, "same-key replay ok");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id}`), 3, "still 3 rows");
  void A;
});

sc("P2", "replace state rules, permissions and bad video", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const A = await reserveOk(t, room, a.jar, "A");
  const rev = (await roomRow(room.id)).revision;
  const orig = await dbRow(A.id);
  const nv = vid("N");
  t.status(await rsvPost(room, b.jar, A.id, "replace", { videoId: nv }), 403, "another guest cannot replace");
  t.status(await rsvPost(room, new Jar(), A.id, "replace", { videoId: nv }), [401, 403, 404], "no cookie refused");
  t.status(await rsvPost(room, a.jar, crypto.randomUUID(), "replace", { videoId: nv }), 404, "unknown id 404");
  t.status(await rsvPost(room, a.jar, "x", "replace", { videoId: nv }), 404, "non-uuid id 404");
  t.status(await rsvPost(room, a.jar, A.id, "replace", {}), "4xx", "neither videoId nor versionId refused");
  t.status(await rsvPost(room, a.jar, A.id, "replace", { videoId: nv, versionId: crypto.randomUUID() }), "4xx", "both refused");
  t.status(await rsvPost(room, a.jar, A.id, "replace", { videoId: "short" }), "4xx", "bad id refused");
  t.status(await rsvPost(room, a.jar, A.id, "replace", { videoId: vid("gone") }), "4xx", "a gone video cannot be the replacement");
  t.status(await rsvPost(room, a.jar, A.id, "replace", { videoId: vid("invalid") }), "4xx", "an invalid video cannot be the replacement");
  t.status(await rsvPost(room, a.jar, A.id, "replace", { videoId: nv }, { origin: "https://evil.example" }), 403, "foreign Origin 403");
  const same = await dbRow(A.id);
  t.eq([same.video_id, same.title, (await roomRow(room.id)).revision], [orig.video_id, orig.title, rev], "every refusal left the row and revision alone");
  for (const status of ["COMPLETED", "CANCELLED", "SKIPPED", "FAILED", "PLAYING", "CALLED"]) {
    const s = await seedRow(room, a.pid, a.pid, "ST", status);
    const r = await rsvPost(room, a.jar, s.id, "replace", { videoId: vid("RP") });
    t.status(r, "4xx", `${status} song cannot be replaced`);
    t.eq((await dbRow(s.id)).video_id, s.videoId, `${status} video unchanged`);
  }
  const nr = await seedRow(room, a.pid, a.pid, "NR", "NEEDS_REPLACEMENT");
  const fixId = vid("FIX");
  t.status(await rsvPost(room, a.jar, nr.id, "replace", { videoId: fixId }), 200, "NEEDS_REPLACEMENT song can be replaced");
  const fixed = await dbRow(nr.id);
  t.eq([fixed.status, fixed.video_id], ["PENDING", fixId], "it is waiting again with the new video (plan: once replaced it is next-eligible)");
  t.status(await rsvPost(room, room.host, A.id, "replace", { videoId: vid("HP") }), 200, "host can replace any song");
});

sc("P3", "replace with a songbook version (versionId); unpublished version refused", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Ver");
  const A = await reserveOk(t, room, g.jar, "A");
  t.status(await rsvPost(room, g.jar, A.id, "replace", { versionId: CAT.tadhana.v2 }), 200, "replace with a published version");
  const row = await dbRow(A.id);
  t.eq([row.video_id, row.version_id], [CATV.tad2, CAT.tadhana.v2], "video and version_id set from the catalog");
  t.ok(/tadhana/i.test(row.title ?? ""), `title comes from the song (got ${row.title})`);
  t.status(await rsvPost(room, g.jar, A.id, "replace", { versionId: CAT.hidden.v }), "4xx", "a PENDING (unmoderated) version cannot be reserved by id (brief: unapproved contributions stay out)");
  t.eq((await dbRow(A.id)).video_id, CATV.tad2, "row unchanged after refusal");
});

// =====================================================================
// H  host overrides: move, play-next, reset, defer, mode
// =====================================================================
async function seedFair(): Promise<{ room: Room; mig: Guest; kov: Guest; raf: Guest; ids: Record<string, string> }> {
  const room = await mkRoom();
  const [mig, kov, raf] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa")];
  const ids: Record<string, string> = {};
  const noop = { ok() {}, eq() {}, status() {}, envelope() {} } as unknown as T;
  for (const [g, l] of [[mig, "A"], [mig, "B"], [mig, "C"], [kov, "D"], [raf, "F"]] as const) ids[l] = (await reserveOk(noop, room, g.jar, l)).id;
  return { room, mig, kov, raf, ids };
}
type Fair = Awaited<ReturnType<typeof seedFair>>;
const ranks = async (room: Room) => (await sql`SELECT manual_rank AS r FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING' ORDER BY created_seq`).map((x) => x.r as number | null);

sc("H1", "move up/down: freezes order into manual_rank, swaps; new arrivals sort after ranked; reset returns to rotation", async (t) => {
  const { room, kov, ids } = await seedFair();
  t.eq(await pendingOrder(room, room.host), "ADFBC", "rotation before");
  const rev = (await roomRow(room.id)).revision;
  const up = await rsvPost(room, room.host, ids.F, "move", { direction: "up" });
  t.status(up, 200, "move F up");
  t.eq(await pendingOrder(room, room.host), "AFDBC", "F swapped with D");
  t.eq((await roomRow(room.id)).revision - rev, 1, "one revision bump");
  const rk = (await ranks(room)).filter((x) => x !== null) as number[];
  t.eq([...rk].sort(), [1, 2, 3, 4, 5], "ranks frozen as 1..5 over the pending songs (plan Assumptions)");
  t.status(await rsvPost(room, room.host, ids.A, "move", { direction: "down" }), 200, "move A down");
  t.eq(await pendingOrder(room, room.host), "FADBC", "A swapped with F");
  await reserveOk(t, room, kov.jar, "X");
  t.eq(await pendingOrder(room, room.host), "FADBCX", "a new arrival sorts after the ranked songs");
  t.status(await hostPost(room, "queue/reset"), 200, "reset to rotation");
  t.eq((await ranks(room)).every((x) => x === null), true, "all manual ranks cleared");
  t.eq(await pendingOrder(room, room.host), "ADFBXC", "rotation restored, X is Kovie's round-1 song");
  t.status(await hostPost(room, "queue/reset"), 200, "reset when nothing is ranked is harmless");
  t.eq(await pendingOrder(room, room.host), "ADFBXC", "unchanged");
});

sc("H2", "move: edges and bad targets leave the queue alone; permissions", async (t) => {
  const { room, mig, ids } = await seedFair();
  const rev = (await roomRow(room.id)).revision;
  const first = await rsvPost(room, room.host, ids.A, "move", { direction: "up" });
  t.ok(first.status < 500, `move the first song up does not 5xx (got ${first.status})`);
  const last = await rsvPost(room, room.host, ids.C, "move", { direction: "down" });
  t.ok(last.status < 500, `move the last song down does not 5xx (got ${last.status})`);
  t.eq(await pendingOrder(room, room.host), "ADFBC", "edge moves change nothing");
  t.eq((await roomRow(room.id)).revision, rev, "edge moves bump nothing (handoff: no-op, no event)");
  for (const body of [{ direction: "sideways" }, {}, { direction: 1 }]) t.status(await rsvPost(room, room.host, ids.D, "move", body), "4xx", `body ${JSON.stringify(body)} refused`);
  t.status(await rsvPost(room, room.host, crypto.randomUUID(), "move", { direction: "up" }), 404, "unknown id 404");
  t.status(await rsvPost(room, room.host, "nope", "move", { direction: "up" }), 404, "non-uuid 404");
  t.status(await rsvPost(room, mig.jar, ids.D, "move", { direction: "up" }), 403, "guest cannot move (even their own song)");
  t.status(await rsvPost(room, mig.jar, ids.A, "move", { direction: "down" }), 403, "guest cannot move their own song");
  const o = await mkRoom();
  const og = await mkGuest(o, "Oz");
  const O = await reserveOk(t, o, og.jar, "O");
  t.status(await rsvPost(room, room.host, O.id, "move", { direction: "up" }), 404, "another room's reservation 404");
  const done = await seedRow(room, mig.pid, mig.pid, "DN", "COMPLETED");
  t.status(await rsvPost(room, room.host, done.id, "move", { direction: "up" }), "4xx", "a COMPLETED song cannot be moved");
  t.status(await rsvPost(room, room.host, ids.D, "move", { direction: "up" }, { origin: null }), 403, "missing Origin 403");
  t.eq(await pendingOrder(room, room.host), "ADFBC", "order untouched by every refusal");
  t.eq((await ranks(room)).every((x) => x === null), true, "no ranks frozen by refusals");
});

sc("H3", "move replay and race: same key swaps once; parallel moves leave distinct ranks", async (t) => {
  const { room, ids } = await seedFair();
  const k = key();
  t.status(await rsvPost(room, room.host, ids.F, "move", { direction: "up" }, { idem: k }), 200, "move");
  t.status(await rsvPost(room, room.host, ids.F, "move", { direction: "up" }, { idem: k }), 200, "same key again");
  t.eq(await pendingOrder(room, room.host), "AFDBC", "moved once, not twice");
  const rs = await Promise.all([ids.B, ids.C, ids.D].map((id) => rsvPost(room, room.host, id, "move", { direction: "up" })));
  t.ok(rs.every((r) => r.status === 200), `parallel moves all 200 (${rs.map((r) => r.status)})`);
  const rk = (await ranks(room)) as number[];
  t.eq(new Set(rk).size, rk.length, "manual ranks are distinct after the race");
  t.eq([...rk].sort(), [1, 2, 3, 4, 5], "ranks are exactly 1..5");
});

sc("H4", "move in FIFO works the same; mode switch clears ranks and restores rotation", async (t) => {
  const { room, ids } = await seedFair();
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }), 200, "to fifo");
  t.eq(await pendingOrder(room, room.host), "ABCDF", "fifo order");
  t.status(await rsvPost(room, room.host, ids.D, "move", { direction: "up" }), 200, "move D up in fifo");
  t.eq(await pendingOrder(room, room.host), "ABDCF", "D above C");
  t.status(await hostPost(room, "queue/mode", { mode: "fair" }), 200, "to fair clears ranks");
  t.eq((await ranks(room)).every((x) => x === null), true, "ranks cleared by the mode switch (plan Assumptions)");
  t.eq(await pendingOrder(room, room.host), "ADFBC", "pure rotation after the switch");
  t.status(await rsvPost(room, room.host, ids.F, "move", { direction: "up" }), 200, "rank again in fair");
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }), 200, "to fifo clears ranks too");
  t.eq((await ranks(room)).every((x) => x === null), true, "ranks cleared");
  t.eq(await pendingOrder(room, room.host), "ABCDF", "plain fifo");
});

sc("N1", "play-next: pins one song to the front; a second play-next moves the single pin; arrivals never displace it", async (t) => {
  const { room, kov, ids } = await seedFair();
  const rev = (await roomRow(room.id)).revision;
  t.status(await rsvPost(room, room.host, ids.C, "play-next"), 200, "play C next");
  t.eq(await pendingOrder(room, room.host), "CADFB", "C first, rest in rotation");
  t.eq((await roomRow(room.id)).revision - rev, 1, "one revision bump");
  t.eq((await queueOf(room, room.host))[0].pinnedNext, true, "snapshot marks the pinned row");
  t.status(await rsvPost(room, room.host, ids.B, "play-next"), 200, "play B next");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "at most one pin per room (plan Review fixes)");
  t.eq(await pendingOrder(room, room.host), "BADFC", "B first, C back in its rotation slot");
  await reserveOk(t, room, kov.jar, "N");
  t.eq((await pendingOrder(room, room.host))[0], "B", "a new arrival does not displace the pinned song (brief s9.1)");
  const ev = await eventCount(room.id);
  t.status(await rsvPost(room, room.host, ids.B, "play-next"), 200, "play-next on the already pinned song");
  t.eq((await pendingOrder(room, room.host))[0], "B", "still first");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "still one pin");
  void ev;
  t.status(await rsvPost(room, room.host, ids.B, "cancel"), 200, "cancel the pinned song");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 0, "cancelling the pinned row clears the pin (plan Review fixes)");
  t.eq((await pendingOrder(room, room.host)).includes("B"), false, "B gone");
});

sc("N2", "play-next: permissions, bad targets, replay and race", async (t) => {
  const { room, mig, ids } = await seedFair();
  const rev = (await roomRow(room.id)).revision;
  t.status(await rsvPost(room, mig.jar, ids.A, "play-next"), 403, "guest cannot play-next even their own");
  t.status(await rsvPost(room, room.host, crypto.randomUUID(), "play-next"), 404, "unknown id 404");
  t.status(await rsvPost(room, room.host, "nope", "play-next"), 404, "non-uuid 404");
  const done = await seedRow(room, mig.pid, mig.pid, "DN", "COMPLETED");
  t.status(await rsvPost(room, room.host, done.id, "play-next"), "4xx", "COMPLETED song cannot be pinned");
  t.status(await rsvPost(room, room.host, ids.A, "play-next", {}, { origin: "https://evil.example" }), 403, "foreign Origin 403");
  t.status(await rsvPost(room, room.host, ids.A, "play-next", {}, { idem: null }), "4xx", "missing key refused");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 0, "nothing pinned by refusals");
  t.eq((await roomRow(room.id)).revision, rev + 0, "no revision change from refusals");
  const k = key();
  await rsvPost(room, room.host, ids.C, "play-next", {}, { idem: k });
  const ev = await eventCount(room.id);
  t.status(await rsvPost(room, room.host, ids.C, "play-next", {}, { idem: k }), 200, "same-key replay");
  t.eq(await eventCount(room.id), ev, "replay emits nothing");
  const rs = await Promise.all([ids.A, ids.B, ids.D, ids.F].map((id) => rsvPost(room, room.host, id, "play-next")));
  t.ok(rs.every((r) => r.status === 200), `racing play-nexts all 200 (${rs.map((r) => r.status)})`);
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "exactly one pin after four racing play-nexts");
});

sc("D1", "defer singer (fair): their pending songs move back one round; repeat adds another; replay once", async (t) => {
  const room = await mkRoom();
  const [mig, kov, raf, jd] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa"), await mkGuest(room, "JD")];
  for (const [g, l] of [[mig, "A"], [mig, "B"], [mig, "C"], [kov, "D"], [kov, "E"], [raf, "F"], [jd, "G"]] as const) await reserveOk(t, room, g.jar, l);
  const rev = (await roomRow(room.id)).revision;
  const k = key();
  const r = await post(`/api/rooms/${room.id}/performers/${mig.pid}/defer`, { jar: room.host, body: {}, idem: k });
  t.status(r, 200, "defer Miguel");
  t.eq(await pendingOrder(room, room.host), "DFGAEBC", "Miguel's songs each move back a round: D F G | A E | B | C");
  t.eq((await roomRow(room.id)).revision - rev, 1, "one revision bump");
  t.status(await post(`/api/rooms/${room.id}/performers/${mig.pid}/defer`, { jar: room.host, body: {}, idem: k }), 200, "same-key replay");
  t.eq(await pendingOrder(room, room.host), "DFGAEBC", "replay did not defer twice");
  t.status(await post(`/api/rooms/${room.id}/performers/${mig.pid}/defer`, { jar: room.host, body: {} }), 200, "defer Miguel again (new key)");
  t.eq(await pendingOrder(room, room.host), "DFGEABC", "second defer pushes him one more round back: D F G | E | A | B | C");
  const spent = await seedRow(room, mig.pid, mig.pid, "DN", "COMPLETED", 0);
  await post(`/api/rooms/${room.id}/performers/${mig.pid}/defer`, { jar: room.host, body: {} });
  t.eq((await dbRow(spent.id)).round, 0, "a COMPLETED song's round is never changed by defer");
});

sc("D2", "defer: FIFO 409, guest 403, bad targets; nothing changes", async (t) => {
  const { room, mig, kov } = await seedFair();
  const d = (pid: string, jar: Jar, o: Opts = {}) => post(`/api/rooms/${room.id}/performers/${pid}/defer`, { jar, body: {}, ...o });
  const rev = (await roomRow(room.id)).revision;
  const before = await ranks(room);
  t.status(await d(mig.pid, mig.jar), 403, "a guest cannot defer (even themselves)");
  t.status(await d(mig.pid, kov.jar), 403, "a guest cannot defer someone else");
  t.status(await d(crypto.randomUUID(), room.host), 404, "unknown person 404");
  t.status(await d("nope", room.host), 404, "non-uuid 404");
  const o = await mkRoom();
  const og = await mkGuest(o, "Oz");
  const ogSong = await reserveOk(t, o, og.jar, "O");
  const ogRound = (await dbRow(ogSong.id)).round;
  t.status(await d(og.pid, room.host), 404, "a person of another room 404 (slice 1 convention: other room's participant ids are 404)");
  t.eq((await dbRow(ogSong.id)).round, ogRound, "the other room's song was not deferred");
  t.status(await d(mig.pid, room.host, { origin: "https://evil.example" }), 403, "foreign Origin 403");
  t.eq(await pendingOrder(room, room.host), "ADFBC", "fair order untouched");
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }), 200, "to fifo");
  const rev2 = (await roomRow(room.id)).revision;
  const f = await d(mig.pid, room.host);
  t.status(f, 409, "defer in FIFO is refused (plan Decisions: FIFO defer hidden; task: FIFO 409)");
  t.envelope(f, "FIFO defer envelope");
  t.eq([await pendingOrder(room, room.host), (await roomRow(room.id)).revision], ["ABCDF", rev2], "FIFO order and revision untouched");
  void rev; void before;
  t.status(await hostPost(room, "queue/mode", { mode: "fair" }), 200, "back to fair");
  t.eq(await pendingOrder(room, room.host), "ADFBC", "rotation intact (defer never ran)");
});

sc("D3", "defer a singer with no pending songs, and the host: no 5xx, nothing invented", async (t) => {
  const { room, raf } = await seedFair();
  const lone = await mkGuest(room, "Idle");
  const hostPid = await pidOf(room, room.host);
  for (const [label, pid] of [["singer without songs", lone.pid], ["host", hostPid]] as const) {
    const rev = (await roomRow(room.id)).revision;
    const r = await post(`/api/rooms/${room.id}/performers/${pid}/defer`, { jar: room.host, body: {} });
    t.ok(r.status < 500, `${label}: no 5xx (got ${r.status})`);
    t.eq(await pendingOrder(room, room.host), "ADFBC", `${label}: queue unchanged`);
    t.ok((await roomRow(room.id)).revision - rev <= 1, `${label}: at most one revision`);
  }
  void raf;
});

sc("H5", "queue/mode and queue/reset: host only, validation", async (t) => {
  const { room, mig } = await seedFair();
  const rev = (await roomRow(room.id)).revision;
  t.status(await post(`/api/rooms/${room.id}/queue/mode`, { jar: mig.jar, body: { mode: "fifo" } }), 403, "guest cannot switch mode");
  t.status(await post(`/api/rooms/${room.id}/queue/reset`, { jar: mig.jar, body: {} }), 403, "guest cannot reset");
  for (const [label, body] of [["random", { mode: "random" }], ["empty", {}], ["number", { mode: 1 }], ["null", { mode: null }], ["upper case", { mode: "FIFO" }]] as const) t.status(await hostPost(room, "queue/mode", body), "4xx", `mode ${label} refused`);
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }, { origin: "https://evil.example" }), 403, "foreign Origin 403");
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }, { idem: null }), "4xx", "missing key refused");
  t.status(await hostPost(room, "queue/reset", {}, { origin: null }), 403, "reset without Origin 403");
  t.eq([(await roomRow(room.id)).revision, (await snap(room, room.host)).json.data.room.settings.queueMode], [rev, "fair"], "nothing changed");
  const o = await mkRoom();
  t.status(await post(`/api/rooms/${room.id}/queue/mode`, { jar: o.host, body: { mode: "fifo" } }), [401, 403, 404], "another room's host cannot switch this room");
  t.status(await post(`/api/rooms/${room.id}/queue/reset`, { jar: o.host, body: {} }), [401, 403, 404], "another room's host cannot reset this room");
  t.status(await post(`/api/rooms/${room.id}/queue/mode`, { jar: new Jar(), body: { mode: "fifo" } }), [401, 403, 404], "no cookie refused");
  const k = key();
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }, { idem: k }), 200, "switch");
  const ev = await eventCount(room.id);
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }, { idem: k }), 200, "replay");
  t.eq(await eventCount(room.id), ev, "replay emits nothing");
});

sc("H6", "host-only endpoints refuse pending guests and the stage screen", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const pending = await mkGuest(room, "Wait");
  const stage = await mkStage(room);
  const hostPid = await pidOf(room, room.host);
  const gA = await mkGuest(room, "App");
  await post(`/api/rooms/${room.id}/participants/${gA.pid}/approve`, { jar: room.host });
  const A = await reserveOk(t, room, gA.jar, "A");
  const rev = (await roomRow(room.id)).revision;
  for (const [who, jar] of [["pending guest", pending.jar], ["STAGE", stage]] as const) {
    t.status(await rsvPost(room, jar, A.id, "move", { direction: "up" }), who === "STAGE" ? 404 : 403, `${who}: move`);
    t.status(await rsvPost(room, jar, A.id, "play-next"), who === "STAGE" ? 404 : 403, `${who}: play-next`);
    t.status(await post(`/api/rooms/${room.id}/performers/${gA.pid}/defer`, { jar, body: {} }), who === "STAGE" ? 404 : 403, `${who}: defer`);
    t.status(await post(`/api/rooms/${room.id}/queue/reset`, { jar, body: {} }), who === "STAGE" ? 404 : 403, `${who}: reset`);
    t.status(await post(`/api/rooms/${room.id}/queue/mode`, { jar, body: { mode: "fifo" } }), who === "STAGE" ? 404 : 403, `${who}: mode`);
    t.status(await rsvPost(room, jar, A.id, "cancel"), who === "STAGE" ? 404 : 403, `${who}: cancel`);
    t.status(await rsvPost(room, jar, A.id, "replace", { videoId: vid("RR") }), who === "STAGE" ? 404 : 403, `${who}: replace`);
  }
  t.eq((await roomRow(room.id)).revision, rev, "nothing changed");
  void hostPid;
});

// =====================================================================
// X  POST /api/rooms/[id]/participants/[pid]/remove cancels their songs
// =====================================================================
sc("RM1", "remove guest: their PENDING and NEEDS_REPLACEMENT songs are CANCELLED in the same change; others untouched", async (t) => {
  const room = await mkRoom();
  const [mig, kov] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie")];
  const A = await reserveOk(t, room, mig.jar, "A");
  const B = await reserveOk(t, room, mig.jar, "B");
  const D = await reserveOk(t, room, kov.jar, "D");
  const E = await reserveOk(t, room, kov.jar, "E");
  const hostFor = await reserve(room, room.host, { videoId: vid("H"), performerId: mig.pid });
  t.status(hostFor, 201, "host reserves a song for Miguel");
  const nr = await seedRow(room, mig.pid, mig.pid, "NR", "NEEDS_REPLACEMENT");
  const done = await seedRow(room, mig.pid, mig.pid, "DN", "COMPLETED");
  await rsvPost(room, room.host, A.id, "play-next");
  const before = { d: await dbRow(D.id), e: await dbRow(E.id) };
  const rev = (await roomRow(room.id)).revision;
  const r = await post(`/api/rooms/${room.id}/participants/${mig.pid}/remove`, { jar: room.host });
  t.status(r, 200, "remove Miguel");
  for (const [label, id] of [["A", A.id], ["B", B.id], ["host-reserved H", hostFor.json.data.id], ["NEEDS_REPLACEMENT", nr.id]] as const) {
    const row = await dbRow(id);
    t.eq(row.status, "CANCELLED", `${label} CANCELLED`);
    t.ok(row.finished_at, `${label} finished_at set`);
  }
  t.eq((await dbRow(done.id)).status, "COMPLETED", "his COMPLETED song keeps its history");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 0, "the removed guest's pinned song no longer holds the pin");
  t.eq(await pendingOrder(room, room.host), "DE", "queue is just Kovie's songs");
  const after = { d: await dbRow(D.id), e: await dbRow(E.id) };
  t.eq([after.d.status, after.d.round, after.d.created_seq, after.e.status, after.e.round], [before.d.status, before.d.round, before.d.created_seq, before.e.status, before.e.round], "Kovie's songs untouched");
  t.eq((await roomRow(room.id)).revision - rev, 1, "one revision bump for the whole removal");
  t.eq((await queueOf(room, kov.jar)).some((q) => q.performerId === mig.pid), false, "guest view: no Miguel rows");
  t.status(await rsvPost(room, mig.jar, B.id, "cancel"), [401, 403, 404], "removed guest can no longer act");
  const rejoin = await mkGuest(room, "Miguel");
  t.eq((await snap(room, rejoin.jar)).json.data.mine, [], "a fresh Miguel starts with no songs");
});

sc("RM2", "remove guest: second removal and other rooms leave songs alone", async (t) => {
  const room = await mkRoom();
  const o = await mkRoom();
  const [a, og] = [await mkGuest(room, "Ann"), await mkGuest(o, "Oz")];
  const A = await reserveOk(t, room, a.jar, "A");
  const O = await reserveOk(t, o, og.jar, "O");
  t.status(await post(`/api/rooms/${room.id}/participants/${og.pid}/remove`, { jar: room.host }), 404, "host cannot remove another room's guest");
  t.eq([(await dbRow(O.id)).status, (await dbRow(A.id)).status], ["PENDING", "PENDING"], "no songs cancelled");
  t.status(await post(`/api/rooms/${room.id}/participants/${a.pid}/remove`, { jar: a.jar }), 403, "a guest cannot remove themselves");
  t.eq((await dbRow(A.id)).status, "PENDING", "still pending");
  t.status(await post(`/api/rooms/${room.id}/participants/${a.pid}/remove`, { jar: room.host }), 200, "host removes Ann");
  t.eq((await dbRow(A.id)).status, "CANCELLED", "cancelled");
  const rev = (await roomRow(room.id)).revision;
  const again = await post(`/api/rooms/${room.id}/participants/${a.pid}/remove`, { jar: room.host });
  t.ok(again.status < 500, `second removal does not 5xx (got ${again.status})`);
});

// =====================================================================
// F / E / I / L  rounds from history, events, keys, long queues
// =====================================================================
sc("F1", "fair rounds count COMPLETED and SKIPPED turns only; FAILED and CANCELLED are not turns", async (t) => {
  const room = await mkRoom();
  const [mig, kov, raf, jd] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa"), await mkGuest(room, "JD")];
  await seedRow(room, mig.pid, mig.pid, "S1", "COMPLETED", 0);
  await seedRow(room, kov.pid, kov.pid, "S2", "SKIPPED", 0);
  await seedRow(room, raf.pid, raf.pid, "S3", "FAILED", 0);
  await seedRow(room, raf.pid, raf.pid, "S4", "CANCELLED", 0);
  await reserveOk(t, room, raf.jar, "Y");
  await reserveOk(t, room, mig.jar, "X");
  await reserveOk(t, room, kov.jar, "Z");
  await reserveOk(t, room, jd.jar, "W");
  const rounds = Object.fromEntries((await sql`SELECT video_id, round FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING'`).map((r) => [labelOf(r.video_id), r.round]));
  t.eq(rounds, { Y: 0, X: 1, Z: 1, W: 0 }, "rounds: Rafa 0 (no turns taken), Miguel 1 (COMPLETED), Kovie 1 (SKIPPED), JD 0 (plan Approach 1)");
  t.eq(await pendingOrder(room, room.host), "YWXZ", "singers who have not sung go first even though they reserved later");
});

sc("F3", "which finished states count as a turn, one at a time: COMPLETED and SKIPPED yes; FAILED and CANCELLED no (NEEDS_REPLACEMENT: plan disagrees with itself, see F4)", async (t) => {
  for (const [status, want] of [["COMPLETED", 1], ["SKIPPED", 1], ["FAILED", 0], ["CANCELLED", 0]] as const) {
    const room = await mkRoom();
    const g = await mkGuest(room, "Solo");
    await seedRow(room, g.pid, g.pid, "OLD", status, 0);
    const y = await reserveOk(t, room, g.jar, "Y");
    t.eq((await dbRow(y.id)).round, want, `a singer with one ${status} song reserves a new one: round ${want} (plan Approach 1)`);
  }
});

sc("F4", "a singer holding a NEEDS_REPLACEMENT song: new song's round is recorded, not asserted (plan: 'not a turn' vs 'keeps round on replace' and counts toward maxPending)", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Solo");
  await seedRow(room, g.pid, g.pid, "OLD", "NEEDS_REPLACEMENT", 0);
  const y = await reserveOk(t, room, g.jar, "Y");
  const round = (await dbRow(y.id)).round;
  t.ok(round === 0 || round === 1, `round is 0 (NEEDS_REPLACEMENT excluded from the index) or 1 (it keeps its slot); observed ${round}`);
});

sc("F2", "ranked order survives cancel; arrivals after ranking sort last; pin and rank together", async (t) => {
  const { room, kov, ids } = await seedFair();
  await rsvPost(room, room.host, ids.F, "move", { direction: "up" });
  t.eq(await pendingOrder(room, room.host), "AFDBC", "ranked");
  await rsvPost(room, room.host, ids.D, "cancel");
  t.eq(await pendingOrder(room, room.host), "AFBC", "cancelling a ranked song leaves the others in their ranked order");
  await rsvPost(room, room.host, ids.C, "play-next");
  t.eq(await pendingOrder(room, room.host), "CAFB", "pin beats ranks");
  await reserveOk(t, room, kov.jar, "N");
  t.eq(await pendingOrder(room, room.host), "CAFBN", "new arrival after the ranked songs, pin untouched");
  t.status(await hostPost(room, "queue/reset"), 200, "reset");
  t.eq((await ranks(room)).every((x) => x === null), true, "reset clears every rank");
});

sc("E1", "events: a reserve, a move and a cancel each wake connected phones with a reservation./queue. change", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Live");
  const sse = await openSse("E1", room.id, g.jar);
  t.eq(sse.status, 200, "guest stream opens");
  const r1 = await raced(sse.waitFor("reservation.* after reserve", (f) => f.event === "change" && /^(reservation|queue)\./.test(f.json?.type ?? "")), () => reserveOk(t, room, g.jar, "E1A"));
  t.ok(r1.json?.type, `reserve woke the guest stream (${r1.json?.type})`);
  const sec = await reserveOk(t, room, g.jar, "E1B");
  const seen = sse.frames.length;
  const mv = await raced(sse.waitFor("event after host move", (f) => sse.frames.indexOf(f) >= seen && f.event === "change"), () => rsvPost(room, room.host, sec.id, "move", { direction: "up" }));
  t.ok(/^(reservation|queue)\./.test(mv.json?.type ?? ""), `host move woke the guest stream (${mv.json?.type})`);
  const seen2 = sse.frames.length;
  const mode = await raced(sse.waitFor("event after mode switch", (f) => sse.frames.indexOf(f) >= seen2 && f.event === "change"), () => hostPost(room, "queue/mode", { mode: "fifo" }));
  t.ok(/^(reservation|queue)\./.test(mode.json?.type ?? ""), `mode switch woke the stream (${mode.json?.type})`);
  const text = JSON.stringify(sse.frames.map((f) => f.data));
  t.ok(!text.includes(g.token) && !text.includes(room.host.tokenFor(room.id)!) && !text.includes(g.recovery), "no credentials in any frame");
  sse.close();
});

sc("I1", "idempotency keys are not shared between people or rooms", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const k = key();
  const A = await reserve(room, a.jar, { videoId: vid("IA") }, { idem: k });
  t.status(A, 201, "Ann reserves");
  const B = await reserve(room, b.jar, { videoId: vid("IB") }, { idem: k });
  t.ok(B.json?.data?.id !== A.json?.data?.id || B.status >= 400, `Ben reusing Ann's key never gets Ann's reservation back (got ${B.status} ${B.text.slice(0, 80)})`);
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE performer_id = ${a.pid}`), 1, "Ann has her one song");
  t.ok(!B.text.includes(a.pid), "Ben's response does not name Ann's participant id");
  const o = await mkRoom();
  const og = await mkGuest(o, "Oz");
  const C = await reserve(o, og.jar, { videoId: vid("IC") }, { idem: k });
  t.ok(C.json?.data?.id !== A.json?.data?.id, "another room reusing the key gets nothing of Ann's");
  t.ok(!C.text.includes(a.pid) && !C.text.includes(room.id), "no ids from the first room in the second room's response");
  const diff = await reserve(room, a.jar, { videoId: vid("ID") }, { idem: k });
  t.ok(diff.status < 500, `same key, different body, same person does not 5xx (got ${diff.status})`);
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE performer_id = ${a.pid}`), 1, "no second row from the reused key");
});

sc("C4", "who may cancel/replace: the performer (host reserved for them) yes; a bystander and a phoneless singer's neighbour no", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const forA = await reserve(room, room.host, { videoId: vid("HA"), performerId: a.pid });
  t.status(forA, 201, "host reserves for Ann");
  t.status(await rsvPost(room, b.jar, forA.json.data.id, "cancel"), 403, "Ben cannot cancel Ann's song");
  t.status(await rsvPost(room, a.jar, forA.json.data.id, "replace", { videoId: vid("HB") }), 200, "Ann (performer) can replace the song the host reserved for her");
  const ph = await reserve(room, room.host, { videoId: vid("PH"), newPerformerName: "No Phone" });
  t.status(await rsvPost(room, a.jar, ph.json.data.id, "cancel"), 403, "a guest cannot cancel a phoneless singer's song");
  t.status(await rsvPost(room, room.host, ph.json.data.id, "cancel"), 200, "host can");
  t.status(await rsvPost(room, a.jar, forA.json.data.id, "cancel"), 200, "Ann (performer) cancels the host-made reservation");
});

sc("C5", "mixed race: reserves, cancels, moves, defers and mode switches together never 5xx or corrupt keys", async (t) => {
  const room = await mkRoom();
  const gs = await Promise.all(["M1", "M2", "M3", "M4"].map((n) => mkGuest(room, n)));
  const seeded: string[] = [];
  for (const g of gs) seeded.push((await reserveOk(t, room, g.jar, "S")).id);
  const calls: Promise<Res>[] = [];
  for (const g of gs) calls.push(reserve(room, g.jar, { videoId: vid("RC") }));
  calls.push(rsvPost(room, gs[0].jar, seeded[0], "cancel"), rsvPost(room, room.host, seeded[1], "move", { direction: "up" }), rsvPost(room, room.host, seeded[2], "play-next"));
  calls.push(post(`/api/rooms/${room.id}/performers/${gs[3].pid}/defer`, { jar: room.host, body: {} }), hostPost(room, "queue/mode", { mode: "fifo" }), hostPost(room, "queue/mode", { mode: "fair" }), hostPost(room, "queue/reset"));
  const rs = await Promise.all(calls);
  t.ok(rs.every((r) => r.status < 500), `no 5xx (${rs.map((r) => r.status)})`);
  const seqs = await sql`SELECT created_seq::int AS s FROM reservations WHERE room_id = ${room.id}`;
  t.eq(new Set(seqs.map((r) => r.s)).size, seqs.length, "created_seq still unique");
  t.ok((await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`)) <= 1, "at most one pin");
  const rk = (await sql`SELECT manual_rank AS r FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING' AND manual_rank IS NOT NULL`).map((r) => r.r);
  t.eq(new Set(rk).size, rk.length, "ranks distinct");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND round < 0`), 0, "no negative rounds");
  const evs = await sql`SELECT revision::int AS r FROM room_events WHERE room_id = ${room.id} ORDER BY revision`;
  t.eq(evs.map((e) => e.r), evs.map((_, i) => i + 1), "event revisions are gapless 1..n");
  t.eq((await roomRow(room.id)).revision, evs.length, "room revision equals the event count");
  const s = await snap(room, room.host);
  t.eq(s.json?.data?.queue.filter((q: Json) => q.status === "PENDING").map((q: Json) => q.position), s.json?.data?.queue.filter((q: Json) => q.status === "PENDING").map((_: Json, i: number) => i + 1), "snapshot positions are 1..n with no gaps or ties");
});

sc("H7", "a pinned song: moving it is never a reorder, replacing it keeps the pin", async (t) => {
  const { room, ids } = await seedFair();
  await rsvPost(room, room.host, ids.D, "play-next");
  const mv = await rsvPost(room, room.host, ids.D, "move", { direction: "down" });
  t.ok(mv.status < 500, `moving the pinned song does not 5xx (got ${mv.status})`);
  t.eq((await pendingOrder(room, room.host))[0], "D", "the pinned song is still first (brief s9.1: announced next is not displaced)");
  t.status(await rsvPost(room, room.host, ids.D, "replace", { videoId: vid("DD") }), 200, "replace the pinned song's video");
  t.eq([(await dbRow(ids.D)).pinned_next, (await queueOf(room, room.host))[0].id], [true, ids.D], "still pinned and first after the replace");
});

sc("L1", "long queue (60 songs): snapshot lists all in order with positions 1..60 quickly", async (t) => {
  const room = await mkRoom();
  const people: Guest[] = [];
  for (let i = 0; i < 20; i++) people.push(await mkGuest(room, `G${i}`));
  for (let i = 0; i < 60; i++) await seedRow(room, people[i % 20].pid, people[i % 20].pid, `Q${String(i).padStart(2, "0")}`, "PENDING", Math.floor(i / 20));
  const t0 = Date.now();
  const s = await snap(room, people[0].jar);
  const ms = Date.now() - t0;
  t.status(s, 200, "snapshot");
  const q = s.json.data.queue as Json[];
  t.eq(q.length, 60, "all 60 songs listed");
  t.eq(q.map((x) => x.position), Array.from({ length: 60 }, (_, i) => i + 1), "positions 1..60");
  t.eq(q.map((x) => labelOf(x.videoId)).slice(0, 3), ["Q00", "Q01", "Q02"], "round 0 in created order first");
  t.eq(q.slice(0, 20).every((x) => Number(labelOf(x.videoId).slice(1)) < 20) && q.slice(20, 40).every((x) => Number(labelOf(x.videoId).slice(1)) >= 20 && Number(labelOf(x.videoId).slice(1)) < 40), true, "rounds 0,1,2 in blocks of 20");
  t.eq(s.json.data.mine.length, 3, "`mine` has this singer's 3 songs");
  t.ok(ms < 3000, `snapshot of a 60-song queue answers in under 3 s (took ${ms} ms)`);
  t.ok(s.text.length < 100_000, `snapshot stays small (${s.text.length} bytes)`);
});

sc("P4", "replacing a NEEDS_REPLACEMENT song puts it back in the waiting list (plan is ambiguous where: front vs its old slot)", async (t) => {
  const { room, ids } = await seedFair();
  await sql`UPDATE reservations SET status = 'NEEDS_REPLACEMENT' WHERE id = ${ids.D}`;
  t.eq(await pendingOrder(room, room.host), "AFBC", "while failed it is skipped (plan Approach 1)");
  const q = await queueOf(room, room.host);
  t.eq(q[q.length - 1].status, "NEEDS_REPLACEMENT", "and listed last as needing a video");
  t.status(await rsvPost(room, room.host, ids.D, "replace", { videoId: vid("DX") }), 200, "replace it");
  const order = await pendingOrder(room, room.host);
  t.eq((await queueOf(room, room.host)).filter((q) => q.status === "PENDING").length, 5, `all five songs are waiting again (order now ${order}; plan Approach 1 says front, Assumptions say old slot: recorded, not asserted)`);
  t.eq((await dbRow(ids.D)).status, "PENDING", "status PENDING");
});

sc("T1", "expired room: reserve and queue endpoints refuse without 5xx", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Late");
  const A = await reserveOk(t, room, g.jar, "A");
  await sql`UPDATE rooms SET expires_at = now() - interval '1 minute' WHERE id = ${room.id}`;
  for (const [label, r] of [
    ["reserve", await reserve(room, g.jar, { videoId: vid("T1") })],
    ["cancel", await rsvPost(room, g.jar, A.id, "cancel")],
    ["songbook", await sbGet(room, g.jar, "?q=tad")],
    ["video-check", await check(room, g.jar, yt(vid("T2")))],
    ["mode", await hostPost(room, "queue/mode", { mode: "fifo" })],
  ] as const) t.status(r, "4xx", `${label} in an expired room`);
  t.eq((await dbRow(A.id)).status, "PENDING", "nothing changed");
});

// =====================================================================
// V  POST /api/rooms/[id]/video-check
// =====================================================================
const vcPath = (room: { id: string }) => `/api/rooms/${room.id}/video-check`;
const check = (room: Room, jar: Jar, url: unknown, o: Opts = {}) => post(vcPath(room), { jar, body: { url }, ...o });
const yt = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const waitCache = (videoId: string) => one(sql`SELECT oembed_status, title, channel, fetched_at FROM video_metadata_cache WHERE video_id = ${videoId}`);

sc("V1", "video-check status map: ok / gone / invalid / embed_off (401 and 403) / unknown (5xx and timeout); never claims 'playable'", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Chk");
  const ok = vid("okcheck");
  const r = await check(room, g.jar, yt(ok));
  t.status(r, 200, "ok video");
  const d = r.json?.data ?? {};
  t.eq([d.videoId, d.title, d.channel, d.status, d.thumbnailUrl, d.inCatalog], [ok, `Fixture Karaoke ${ok}`, "Fixture Channel", "ok", `https://i.ytimg.com/vi/${ok}/mqdefault.jpg`, false], "ok: details, status ok, thumbnail built from id");
  t.ok(d.duplicateOf === undefined, "no duplicateOf for a fresh video");
  t.ok(!Object.keys(d).some((k) => /playable|embeddable|verified/i.test(k)), `no key claims the video is playable (brief s7.4; keys: ${Object.keys(d)})`);
  const map: [string, string][] = [["gone", "gone"], ["invalid", "invalid"], ["embedoff", "embed_off"], ["authz", "embed_off"], ["boom", "unknown"]];
  for (const [prefix, status] of map) {
    const id = vid(prefix);
    const x = await check(room, g.jar, yt(id));
    t.status(x, 200, `${prefix}: 200 with a status field`);
    t.eq(x.json?.data?.status, status, `${prefix} -> ${status} (plan Approach 5 status map)`);
    t.eq(x.json?.data?.videoId, id, `${prefix}: videoId echoed`);
    t.ok(x.json?.data?.title === undefined || x.json.data.title === null, `${prefix}: no title invented when YouTube gave none`);
    t.eq(x.json?.data?.thumbnailUrl, `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, `${prefix}: thumbnail still derivable`);
  }
  const slow = vid("slow");
  const t0 = Date.now();
  const s = await check(room, g.jar, yt(slow));
  const ms = Date.now() - t0;
  t.eq(s.json?.data?.status, "unknown", "oEmbed that never answers -> unknown");
  t.ok(ms < 8000, `answered within the 3 s oEmbed timeout plus slack (took ${ms} ms)`);
});

sc("V2", "video-check URL handling: playlist/Mix reduced to one video; non-YouTube and playlist-only rejected in plain words", async (t) => {
  const room = await mkRoom();
  const fresh = async () => (await mkGuest(room, `U${Math.random().toString(36).slice(2, 7)}`)).jar;
  await stubReset();
  const id = vid("pl");
  const reduced: [string, string][] = [
    ["watch + list + index", `https://www.youtube.com/watch?v=${id}&list=PLabcdefghijk&index=3`],
    ["watch + Mix (RD)", `https://www.youtube.com/watch?v=${id}&list=RD${id}&start_radio=1`],
    ["youtu.be + list", `https://youtu.be/${id}?list=PLabcdefghijk`],
    ["mobile host", `https://m.youtube.com/watch?v=${id}&feature=share`],
    ["with timestamp", `https://youtu.be/${id}?t=42`],
  ];
  for (const [label, url] of reduced) {
    const r = await check(room, await fresh(), url);
    t.status(r, 200, `${label}: accepted`);
    t.eq(r.json?.data?.videoId, id, `${label}: reduced to the single video id (brief: playlist and Mix parameters discarded)`);
  }
  const hits = (await stubHits()).filter((h) => h.url.includes(id));
  t.ok(hits.length >= 1 && hits.every((h) => h.url === yt(id)), `oEmbed only ever asked about ${yt(id)} (got ${[...new Set(hits.map((h) => h.url))]})`);
  await stubReset();
  const bad: [string, unknown][] = [
    ["playlist only", "https://www.youtube.com/playlist?list=PLabcdefghijklmnop"],
    ["shorts", `https://www.youtube.com/shorts/${id}`],
    ["vimeo", "https://vimeo.com/123456"],
    ["lookalike host", `https://youtube.com.evil.example/watch?v=${id}`],
    ["youtube in path", `https://evil.example/https://www.youtube.com/watch?v=${id}`],
    ["javascript:", "javascript:alert(1)"],
    ["ftp", `ftp://youtu.be/${id}`],
    ["not a url", "karaoke please"],
    ["empty", ""],
    ["spaces", "    "],
    ["video id too short", "https://youtu.be/abc"],
    ["internal address", "http://169.254.169.254/latest/meta-data"],
    ["localhost", "http://localhost:3130/api/health"],
  ];
  for (const [label, url] of bad) {
    const r = await check(room, await fresh(), url);
    t.status(r, "4xx", `${label}: rejected`);
    t.envelope(r, `${label}: envelope`);
    t.ok(!/undefined|\berror\b|zod|invalid_|expected|stack|\bat \w/i.test(r.json?.error?.message ?? ""), `${label}: message is plain words (got "${r.json?.error?.message}")`);
  }
  const nonYt = (await check(room, await fresh(), "https://vimeo.com/123456")).json?.error?.message ?? "";
  t.ok(/youtube/i.test(nonYt), `non-YouTube message says so (got "${nonYt}")`);
  t.eq((await stubHits()).length, 0, "nothing rejected ever reached oEmbed");
  for (const [label, url] of [["number", 42], ["null", null], ["object", { a: 1 }], ["501 chars", `https://youtu.be/${id}?${"a".repeat(500)}`]] as const) t.status(await check(room, await fresh(), url), "4xx", `url ${label} refused`);
  t.status(await post(vcPath(room), { jar: await fresh(), body: {} }), "4xx", "missing url refused");
  t.status(await post(vcPath(room), { jar: await fresh(), rawBody: "{bad" }), 400, "malformed JSON 400");
  t.status(await post(vcPath(room), { jar: await fresh(), rawBody: JSON.stringify({ url: yt(id), pad: "a".repeat(9000) }) }), 413, ">8 KB body 413");
  t.status(await check(room, await fresh(), yt(id), { origin: "https://evil.example" }), 403, "foreign Origin 403");
  t.status(await check(room, await fresh(), yt(id), { origin: null }), 403, "missing Origin 403");
});

sc("V3", "video-check never fetches the user's URL: only a watch URL built from the validated id", async (t) => {
  const hits: string[] = [];
  const canary = createServer((req, res) => {
    hits.push(req.url ?? "");
    res.end("x");
  });
  await new Promise<void>((r) => canary.listen(0, "127.0.0.1", r));
  const port = (canary.address() as { port: number }).port;
  const room = await mkRoom();
  const g = await mkGuest(room, "Ssrf");
  const id = vid("ss");
  await stubReset();
  const sneaky = [
    `http://127.0.0.1:${port}/watch?v=${id}`,
    `https://www.youtube.com@127.0.0.1:${port}/watch?v=${id}`,
    `https://youtu.be@127.0.0.1:${port}/${id}`,
    `http://localhost:${port}/?u=https://youtu.be/${id}`,
  ];
  for (const u of sneaky) t.status(await check(room, g.jar, u), "4xx", `canary URL rejected: ${u.slice(0, 50)}`);
  const ok = await check(room, g.jar, `https://www.youtube.com/watch?v=${id}&url=http://127.0.0.1:${port}/x&format=xml&oembed=http://127.0.0.1:${port}/y#frag`);
  t.status(ok, 200, "a valid watch URL with hostile extra parameters is reduced to the id");
  const ours = (await stubHits()).filter((h) => h.url.includes(id));
  t.eq(ours.length, 1, "exactly one oEmbed request");
  t.eq([ours[0]?.url, ours[0]?.format], [yt(id), "json"], "oEmbed asked for the canonical watch URL with format=json, nothing from the user's URL");
  await new Promise((r) => setTimeout(r, 300));
  t.eq(hits, [], "the app never contacted any host named in the user's input");
  canary.close();
});

sc("V4", "metadata cache: ok/gone/embed_off/invalid cached, unknown not cached, refreshed after 30 days", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Cache");
  const ok = vid("cok");
  await check(room, g.jar, yt(ok));
  const row = await waitCache(ok);
  t.eq([row?.oembed_status, row?.title, row?.channel], ["ok", `Fixture Karaoke ${ok}`, "Fixture Channel"], "ok result cached");
  await stubReset();
  await check(room, g.jar, yt(ok));
  await check(room, g.jar, yt(ok));
  t.eq((await stubHits()).length, 0, "cached video: no further oEmbed calls");
  for (const [prefix, status] of [["gone", "gone"], ["invalid", "invalid"], ["embedoff", "embed_off"], ["authz", "embed_off"]] as const) {
    const id = vid(prefix);
    await check(room, g.jar, yt(id));
    t.eq((await waitCache(id))?.oembed_status, status, `${prefix} cached as ${status}`);
  }
  const boom = vid("boom");
  await check(room, g.jar, yt(boom));
  t.eq(await waitCache(boom), undefined, "unknown (5xx) is not cached (plan Gotchas: unknown results are not cached)");
  await stubReset();
  await check(room, g.jar, yt(boom));
  t.eq((await stubHits()).filter((h) => h.url.includes(boom)).length, 1, "so the next check asks YouTube again");
  await sql`UPDATE video_metadata_cache SET fetched_at = now() - interval '31 days' WHERE video_id = ${ok}`;
  await stubReset();
  const again = await check(room, g.jar, yt(ok));
  t.eq((await stubHits()).filter((h) => h.url.includes(ok)).length, 1, "entry older than 30 days is refetched (plan Approach 7, ledger #43)");
  t.eq(again.json?.data?.status, "ok", "still ok");
  t.ok(Date.now() - new Date((await waitCache(ok))?.fetched_at).getTime() < 60_000, "fetched_at refreshed");
  await sql`UPDATE video_metadata_cache SET fetched_at = now() - interval '29 days' WHERE video_id = ${ok}`;
  await stubReset();
  await check(room, g.jar, yt(ok));
  t.eq((await stubHits()).length, 0, "a 29-day-old entry is still fresh");
});

sc("V5", "video-check duplicateOf and inCatalog", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const A = await reserveOk(t, room, a.jar, "dupe");
  const r = await check(room, b.jar, yt(A.videoId));
  t.status(r, 200, "check a video someone already reserved");
  t.ok(r.json?.data?.duplicateOf, "duplicateOf present");
  t.ok(JSON.stringify(r.json?.data?.duplicateOf).includes(A.id), "duplicateOf identifies the existing reservation");
  t.ok(!JSON.stringify(r.json?.data).includes(a.token), "no credential in the body");
  const other = await mkRoom();
  const og = await mkGuest(other, "Oz");
  t.ok((await check(other, og.jar, yt(A.videoId))).json?.data?.duplicateOf === undefined, "another room's reservation is not reported (tenant isolation)");
  await rsvPost(room, a.jar, A.id, "cancel");
  t.ok((await check(room, b.jar, yt(A.videoId))).json?.data?.duplicateOf === undefined, "a cancelled reservation is not a duplicate");
  t.eq((await check(room, b.jar, yt(CATV.tad1))).json?.data?.inCatalog, true, "published catalog video: inCatalog true");
  t.eq((await check(room, b.jar, yt(CATV.hidden))).json?.data?.inCatalog, true, "unpublished catalog video: inCatalog true (checkbox hidden, no duplicate catalog row)");
  t.eq((await check(room, b.jar, yt(vid("fresh")))).json?.data?.inCatalog, false, "unknown video: inCatalog false");
  const host = await check(room, room.host, yt(vid("hostchk")));
  t.status(host, 200, "host can check links too");
});

sc("V6", "video-check rate limit: 20 per minute per person, then 429; others unaffected", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Spam"), await mkGuest(room, "Calm")];
  const url = yt(vid("rl"));
  await check(room, a.jar, url);
  const codes: number[] = [200];
  for (let i = 1; i < 20; i++) codes.push((await check(room, a.jar, url)).status);
  t.ok(codes.every((c) => c === 200), `first 20 checks all succeed (${[...new Set(codes)]})`);
  const over = await check(room, a.jar, url);
  t.status(over, 429, "21st check in a minute -> 429");
  t.envelope(over, "429 envelope");
  t.ok(/slow down/i.test(over.json?.error?.message ?? ""), `429 message is the plain 'slow down' copy (got "${over.json?.error?.message}")`);
  t.status(await check(room, b.jar, url), 200, "another guest is not limited");
  t.status(await check(room, room.host, url), 200, "the host is not limited");
});

sc("V7", "songbook rate limit: 60 per minute per person, then 429", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Srch"), await mkGuest(room, "Other")];
  const codes: number[] = [];
  for (let i = 0; i < 60; i++) codes.push((await get(`/api/rooms/${room.id}/songbook?q=tad`, { jar: a.jar })).status);
  t.ok(codes.every((c) => c === 200), `first 60 searches succeed (${[...new Set(codes)]})`);
  const over = await get(`/api/rooms/${room.id}/songbook?q=tad`, { jar: a.jar });
  t.status(over, 429, "61st search in a minute -> 429");
  t.envelope(over, "429 envelope");
  t.status(await get(`/api/rooms/${room.id}/songbook?q=tad`, { jar: b.jar }), 200, "another guest unaffected");
});

// =====================================================================
// K  catalog contributions
// =====================================================================
const contribRows = (videoId: string) => sql`SELECT * FROM catalog_contributions WHERE video_id = ${videoId}`;
const versionRows = (videoId: string) => sql`SELECT * FROM karaoke_versions WHERE video_id = ${videoId}`;

sc("K1", "contribute: stored unpublished with suggestions only; no name, room or reservation data; reservation not blocked", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Secretname Q");
  const videoId = vid("ctr");
  const r = await reserve(room, g.jar, { videoId, contribute: { title: "  Ang Huling El Bimbo ", artist: "Eraserheads", version: "Karaoke HD" } });
  t.status(r, 201, "reserve with contribute");
  t.eq((await dbRow(r.json.data.id))?.status, "PENDING", "the private reservation is live immediately");
  const rows = await contribRows(videoId);
  t.eq(rows.length, 1, "one contribution row");
  t.eq([rows[0]?.suggested_title, rows[0]?.suggested_artist, rows[0]?.suggested_version, rows[0]?.status], ["Ang Huling El Bimbo", "Eraserheads", "Karaoke HD", "PENDING"], "suggestions stored (trimmed), status PENDING = unpublished");
  const blob = JSON.stringify(rows[0]);
  t.ok(!blob.includes("Secretname") && !blob.includes(room.id) && !blob.includes(g.pid) && !blob.includes(r.json.data.id), "row carries no guest name, room id, participant id or reservation id (brief: never publish names or room info)");
  t.eq((await versionRows(videoId)).length, 0, "nothing published to karaoke_versions");
  const sb = await get(`/api/rooms/${room.id}/songbook?q=${encodeURIComponent("huling")}`, { jar: g.jar });
  t.eq(sb.json?.data?.songs, [], "not searchable in the songbook");
  t.ok(!JSON.stringify((await get(`/api/rooms/${room.id}/songbook`, { jar: g.jar })).json?.data?.songs).includes(videoId), "not in the public songs list either");
  const bare = vid("ctb");
  t.status(await reserve(room, g.jar, { videoId: bare, contribute: {} }), 201, "contribute with no details at all");
  const br = await contribRows(bare);
  t.eq([br.length, br[0]?.suggested_title ?? null, br[0]?.status], [1, null, "PENDING"], "a bare contribution stores just the video id (addendum: fields optional)");
  const none = vid("ctn");
  t.status(await reserve(room, g.jar, { videoId: none }), 201, "reserve without contribute");
  t.eq((await contribRows(none)).length, 0, "no contribution unless asked");
});

sc("K2", "contribute dedupe: same video never creates a second row, first suggestions kept; catalog videos create none", async (t) => {
  const room = await mkRoom();
  const [a, b, c] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben"), await mkGuest(room, "Cy")];
  const videoId = vid("ctd");
  await reserve(room, a.jar, { videoId, contribute: { title: "First title" } });
  const second = await reserve(room, b.jar, { videoId, allowDuplicate: true, contribute: { title: "Second title" } });
  t.status(second, 201, "second contributor's reservation succeeds");
  const rows = await contribRows(videoId);
  t.eq(rows.length, 1, "still one contribution row (normalised video id, plan Review fixes)");
  t.eq(rows[0]?.suggested_title, "First title", "first suggestion is kept, not overwritten");
  const inCat = await reserve(room, c.jar, { videoId: CATV.halik, contribute: { title: "Dup of Halik" } });
  t.status(inCat, 201, "reserving a video already in the catalog with contribute");
  t.eq([(await contribRows(CATV.halik)).length, (await versionRows(CATV.halik)).length], [0, 1], "no contribution row and no second karaoke_versions row");
  const unpublished = await reserve(room, c.jar, { videoId: CATV.hidden, contribute: {} });
  t.ok(unpublished.status < 500, `contributing a video that is awaiting moderation does not 5xx (got ${unpublished.status})`);
  t.eq((await contribRows(CATV.hidden)).length, 0, "already known to the catalog: no contribution row");
  const dup = vid("ctx");
  const dd = await reserve(room, a.jar, { videoId: dup });
  t.status(dd, 201, "plain reserve of ctx");
  const refused = await reserve(room, b.jar, { videoId: dup, contribute: { title: "Should not stick" } });
  t.status(refused, 409, "duplicate refused");
  t.eq((await contribRows(dup)).length, 0, "a refused reservation leaves no contribution behind (side effects only on success)");
  const goneId = vid("gone");
  t.status(await reserve(room, b.jar, { videoId: goneId, contribute: { title: "x" } }), "4xx", "blocked video refused");
  t.eq((await contribRows(goneId)).length, 0, "and no contribution row");
  const tooLong = vid("ctl");
  t.status(await reserve(room, b.jar, { videoId: tooLong, contribute: { title: "t".repeat(101) } }), "4xx", "over-long suggestion refused");
  t.eq((await contribRows(tooLong)).length, 0, "no row, no reservation");
  const viaVersion = await reserve(room, c.jar, { versionId: CAT.tadhana.v2, contribute: { title: "ignored" } });
  t.ok(viaVersion.status < 500, `contribute alongside a songbook pick does not 5xx (got ${viaVersion.status})`);
  t.eq((await contribRows(CATV.tad2)).length, 0, "a catalog pick never becomes a contribution");
});

sc("K3", "contribute race: concurrent contributors of one new video produce one row and all reservations", async (t) => {
  const room = await mkRoom();
  const gs = await Promise.all(["K1", "K2", "K3", "K4", "K5"].map((n) => mkGuest(room, n)));
  const videoId = vid("ctr");
  const rs = await Promise.all(gs.map((g) => reserve(room, g.jar, { videoId, allowDuplicate: true, contribute: { title: "Race" } })));
  t.eq(rs.map((r) => r.status), [201, 201, 201, 201, 201], "every reservation succeeds (a lost contribution race must not fail or roll back the reservation)");
  t.eq((await contribRows(videoId)).length, 1, "exactly one contribution row");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND video_id = ${videoId}`), 5, "five reservations");
});

sc("K4", "contribute free text with a NUL byte: refused or cleaned, never a 5xx, never half a reservation", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Nul");
  for (const field of ["title", "artist", "version"]) {
    const videoId = vid("nul");
    const rev = (await roomRow(room.id)).revision;
    const r = await reserve(room, g.jar, { videoId, contribute: { [field]: `a\u0000b` } });
    t.ok(r.status < 500, `contribute.${field} with NUL does not 5xx (got ${r.status})`);
    if (r.status >= 400) {
      t.eq([(await contribRows(videoId)).length, await count(sql`SELECT count(*)::int AS n FROM reservations WHERE video_id = ${videoId}`), (await roomRow(room.id)).revision], [0, 0, rev], `contribute.${field}: refusal leaves no row, no reservation, no revision`);
    } else {
      t.ok(!JSON.stringify(await contribRows(videoId)).includes("\\u0000"), `contribute.${field}: stored text has no NUL`);
    }
  }
});

// =====================================================================
// B  GET /api/rooms/[id]/songbook
// =====================================================================
const sbGet = (room: Room, jar: Jar, qs = "") => get(`/api/rooms/${room.id}/songbook${qs}`, { jar });
const titles = (r: Res): string[] => (r.json?.data?.songs ?? []).map((s: Json) => s.title);

sc("B1", "songbook search: title, artist, alias, case-insensitive, partial prefix, typo tolerance, no match", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Srch");
  for (const [label, q, want] of [
    ["exact title", "Tadhana", ["Tadhana"]],
    ["upper case", "TADHANA", ["Tadhana"]],
    ["partial prefix", "tadh", ["Tadhana"]],
    ["typo (brief: pg_trgm)", "tadhna", ["Tadhana"]],
    ["typo 2", "tadhanna", ["Tadhana"]],
    ["artist", "aegis", ["Halik"]],
    ["artist, words", "up dharma", ["Tadhana"]],
    ["alias (SongAlias)", "kiss", ["Halik"]],
    ["numeric title", "214", ["214"]],
    ["padded", "  halik  ", ["Halik"]],
  ] as const) {
    const r = await sbGet(room, g.jar, `?q=${encodeURIComponent(q)}`);
    t.status(r, 200, `${label}: 200`);
    t.ok(want.every((w) => titles(r).includes(w)), `${label} (q="${q}") finds ${want} (got ${titles(r)})`);
    t.ok(r.json?.data?.reservedTonight?.length === 0, `${label}: reservedTonight only shows for an empty query`);
  }
  for (const q of ["xyzzyplugh", "qqqqqqqq", "zzzzz"]) t.eq(titles(await sbGet(room, g.jar, `?q=${q}`)), [], `no match for "${q}": empty list (UI then offers paste-a-link)`);
  const r = await sbGet(room, g.jar, "?q=tadhana");
  const song = r.json.data.songs[0];
  t.eq(Object.keys(song).sort().join(), "artist,categories,id,title,versions", "song fields");
  t.eq(song.versions.map((v: Json) => v.videoId).sort(), [CATV.tad1, CATV.tad2], "only the PUBLISHED versions are offered (UNAVAILABLE v3 hidden)");
  t.eq(song.versions.filter((v: Json) => v.isDefault).length, 1, "exactly one default version");
  t.eq(song.versions.find((v: Json) => v.isDefault)?.videoId, CATV.tad1, "the default is the seeded default");
  t.ok(song.versions.every((v: Json) => v.thumbnailUrl === `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg` && v.id && v.label !== undefined), "version fields and thumbnail built from id");
});

sc("B2", "songbook only shows PUBLISHED: pending, unavailable and contributed videos never appear", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Pub");
  const vidK = vid("pubc");
  await reserve(room, g.jar, { videoId: vidK, contribute: { title: "Contributed Gem", artist: "Someone" } });
  const probes = ["", "?q=hidden", "?q=nobody", "?q=gem", "?q=withdrawn", "?q=anthem", "?q=gone", "?q=contributed", "?category=opm", "?category=english", "?q=tadhana", "?q=nobody&category=opm"];
  for (const qs of probes) {
    const r = await sbGet(room, g.jar, qs);
    const text = JSON.stringify(r.json?.data?.songs ?? []);
    t.ok(!/Hidden Gem|Withdrawn Anthem|Contributed Gem/.test(text), `${qs || "(empty)"}: no unpublished song listed`);
    t.ok(![CATV.hidden, CATV.unav, CATV.tad3, vidK].some((v) => text.includes(v)), `${qs || "(empty)"}: no unpublished video id leaked`);
  }
  t.eq(titles(await sbGet(room, g.jar, "?q=hidden")), [], "song with only a PENDING version is not searchable");
  t.eq(titles(await sbGet(room, g.jar, "?q=withdrawn")), [], "song with only an UNAVAILABLE version is not searchable");
  await sql`UPDATE karaoke_versions SET status = 'PUBLISHED' WHERE video_id = ${CATV.hidden}`;
  t.eq(titles(await sbGet(room, g.jar, "?q=hidden")), ["Hidden Gem"], "after moderation publishes it, it appears");
  await sql`UPDATE karaoke_versions SET status = 'PENDING' WHERE video_id = ${CATV.hidden}`;
});

sc("B3", "songbook categories, limit 20, empty query = popular picks", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Cat");
  const opm = titles(await sbGet(room, g.jar, "?category=opm"));
  t.eq([...opm].sort(), ["214", "Halik", "Tadhana"], "category opm");
  t.eq(titles(await sbGet(room, g.jar, "?category=christmas")), ["Pasko Na Naman"], "category christmas");
  t.eq(titles(await sbGet(room, g.jar, "?category=nonexistent")), [], "unknown category: empty");
  t.eq(titles(await sbGet(room, g.jar, "?q=tad&category=opm")), ["Tadhana"], "search AND category");
  t.eq(titles(await sbGet(room, g.jar, "?q=tad&category=christmas")), [], "search AND category with no overlap");
  const all = await sbGet(room, g.jar);
  t.ok(titles(all).length <= 20, `empty query returns at most 20 (got ${titles(all).length})`);
  t.eq(titles(all).slice(0, 3), ["Tadhana", "Halik", "214"], "popular picks come first, by popular_rank");
  t.eq(titles(await sbGet(room, g.jar, "?q=limitsong")).length, 20, "25 matches are cut to 20 (plan Approach 5)");
  t.ok(titles(await sbGet(room, g.jar, "?category=english")).length <= 20, "category results are capped at 20");
  t.ok(titles(await sbGet(room, g.jar, "?q=")).length > 0, "blank q behaves like no q");
  t.ok(titles(await sbGet(room, g.jar, "?q=%20%20")).length > 0, "whitespace q behaves like no q");
});

sc("B4", "songbook 'Reserved tonight': last 10 distinct videos of THIS room, only for an empty query", async (t) => {
  const room = await mkRoom();
  const other = await mkRoom();
  const [g, og] = [await mkGuest(room, "Rt"), await mkGuest(other, "Rt2")];
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) ids.push((await reserveOk(t, room, room.host, `RT${String(i).padStart(2, "0")}`)).videoId);
  const dupe = await reserve(room, g.jar, { videoId: ids[11], allowDuplicate: true });
  t.status(dupe, 201, "the same video reserved again");
  const foreign = await reserveOk(t, other, og.jar, "FOREIGN");
  const r = await sbGet(room, g.jar);
  const tonight = r.json?.data?.reservedTonight ?? [];
  t.eq(tonight.length, 10, "10 entries (plan Assumptions)");
  t.eq(new Set(tonight.map((x: Json) => x.videoId)).size, 10, "distinct videos (the duplicate counts once)");
  t.eq([...tonight.map((x: Json) => x.videoId)].sort(), ids.slice(2).sort(), "they are the 10 most recent, not the 2 oldest");
  t.ok(!JSON.stringify(tonight).includes(foreign.videoId), "another room's reservations are not shown");
  t.eq(Object.keys(tonight[0]).sort().join(), "channel,thumbnailUrl,title,videoId", "entry fields: title, channel, thumbnail, video id (no names)");
  t.eq((await sbGet(room, g.jar, "?q=tadhana")).json?.data?.reservedTonight, [], "not shown when searching");
  t.eq((await sbGet(other, og.jar)).json?.data?.reservedTonight.map((x: Json) => x.videoId), [foreign.videoId], "the other room sees only its own");
  const fresh = await mkRoom();
  const fg = await mkGuest(fresh, "Fr");
  t.eq((await sbGet(fresh, fg.jar)).json?.data?.reservedTonight, [], "a fresh room has none");
});

sc("B5", "songbook odd input: too long, SQL metacharacters, wildcards, NUL, emoji never 5xx or alter data", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Odd");
  const songs = await count(sql`SELECT count(*)::int AS n FROM songs`);
  t.status(await sbGet(room, g.jar, `?q=${"a".repeat(101)}`), "4xx", "q of 101 chars refused");
  t.status(await sbGet(room, g.jar, `?category=${"a".repeat(41)}`), "4xx", "category of 41 chars refused");
  for (const q of ["'; DROP TABLE songs; --", "\" OR 1=1 --", "%", "_", "\\", "%%%%", "tad%", "\u{1F3A4}", "ñandú", "a\u0000b", "%00", "‮‮", "<script>alert(1)</script>", "(((", "&|!:*"]) {
    const r = await sbGet(room, g.jar, `?q=${encodeURIComponent(q)}`);
    t.ok(r.status < 500, `q=${JSON.stringify(q)} does not 5xx (got ${r.status})`);
    const c = await sbGet(room, g.jar, `?category=${encodeURIComponent(q)}`);
    t.ok(c.status < 500, `category=${JSON.stringify(q)} does not 5xx (got ${c.status})`);
  }
  t.eq(await count(sql`SELECT count(*)::int AS n FROM songs`), songs, "songs table intact");
  t.eq(titles(await sbGet(room, g.jar, `?q=${encodeURIComponent("%")}`)).length <= 20, true, "wildcard result still capped");
  t.status(await get(`/api/rooms/${room.id}/songbook`, { jar: new Jar() }), [401, 403, 404], "no cookie refused");
});

sc("B6", "reserve from the songbook (versionId): default and alternate versions; unavailable / unpublished refused", async (t) => {
  const room = await mkRoom();
  const [a, b] = [await mkGuest(room, "Ann"), await mkGuest(room, "Ben")];
  const r = await reserve(room, a.jar, { versionId: CAT.tadhana.v1 });
  t.status(r, 201, "reserve default version");
  const row = await dbRow(r.json.data.id);
  t.eq([row.video_id, row.version_id, row.status], [CATV.tad1, CAT.tadhana.v1, "PENDING"], "row carries the catalog video and version id");
  t.ok(/tadhana/i.test(row.title ?? ""), `title comes from the song (got "${row.title}")`);
  t.eq(row.thumbnail_url, `https://i.ytimg.com/vi/${CATV.tad1}/mqdefault.jpg`, "thumbnail from the id");
  const dup = await reserve(room, b.jar, { versionId: CAT.tadhana.v1 });
  t.status(dup, 409, "another guest picking the same version is a duplicate (normalised video id)");
  t.eq(dup.json?.error?.code, "DUPLICATE", "code DUPLICATE");
  t.status(await reserve(room, b.jar, { versionId: CAT.tadhana.v1, allowDuplicate: true }), 201, "allowDuplicate works for catalog picks");
  t.status(await reserve(room, b.jar, { versionId: CAT.tadhana.v2 }), 201, "an alternate version is a different video, no warning");
  const room2 = await mkRoom();
  const g2 = await mkGuest(room2, "Cy");
  for (const [label, versionId] of [["UNAVAILABLE", CAT.tadhana.v3], ["PENDING", CAT.hidden.v], ["UNAVAILABLE-only song", CAT.unavailOnly.v]] as const) {
    t.status(await reserve(room2, g2.jar, { versionId }), "4xx", `${label} version cannot be reserved from the songbook (brief: prevent recommending known unavailable versions)`);
  }
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room2.id}`), 0, "nothing reserved");
  const viaUrl = await reserve(room2, g2.jar, { videoId: CATV.tad2 });
  t.status(viaUrl, 201, "the same video by pasted link works as a plain reservation");
  t.eq((await dbRow(viaUrl.json.data.id)).version_id, null, "no version link for a pasted video");
});

// =====================================================================
// X  envelope over everything seen in this run
// =====================================================================
sc("X1", "every error response in this run is {error:{code,message[,details]}}; no 5xx; no internals leaked", async (t) => {
  const malformed = errorLog.filter((e) => {
    try {
      const j = JSON.parse(e.text);
      const keys = Object.keys(j.error ?? {}).sort().join();
      return !(Object.keys(j).join() === "error" && typeof j.error?.code === "string" && typeof j.error?.message === "string" && (keys === "code,message" || keys === "code,details,message"));
    } catch {
      return true;
    }
  });
  t.eq(malformed.map((e) => `${e.where} ${e.status} ${e.text.slice(0, 80)}`), [], `all ${errorLog.length} error responses have the envelope`);
  t.eq(serverErrors, [], "no 5xx anywhere in the run");
  const leak = errorLog.filter((e) => /postgres|drizzle|stack|node_modules|\bat \w+ \(|select .* from|ECONN|pg_trgm|relation "/i.test(e.text));
  t.eq(leak.map((e) => `${e.where} ${e.text.slice(0, 80)}`), [], "no internals in error messages");
});
// ---------- runner ----------
async function main() {
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : undefined;
  try {
    await sql`SELECT 1 FROM rooms LIMIT 1`;
  } catch (e) {
    console.error(`Setup: ${DB_URL} has no migrated schema; start the dev server against it first (docs/contracts/slice-2-queue.md). ${(e as Error).message}`);
    process.exit(2);
  }
  try {
    const h = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(10_000) });
    if (h.status !== 200) throw new Error(`health ${h.status}`);
  } catch (e) {
    console.error(`Setup: app not reachable at ${BASE} (${(e as Error).message}).`);
    process.exit(2);
  }
  await sql`TRUNCATE rooms CASCADE`;
  CAT = await seedCatalog();
  await sql`SELECT 1`;
  const matches = (s: Scenario) => !only || s.id === only || (only.endsWith("*") && s.id.startsWith(only.slice(0, -1)));
  const picked = scenarios.filter(matches);
  const order = [...picked.filter((s) => s.id !== "X1"), ...picked.filter((s) => s.id === "X1")];
  let pass = 0;
  const failed: string[] = [];
  for (const s of order) {
    const msgs: string[] = [];
    let checks = 0;
    const t: T = {
      ok(c, m) {
        checks++;
        if (!c) msgs.push(m);
      },
      eq(a, e, m) {
        checks++;
        if (JSON.stringify(a) !== JSON.stringify(e)) msgs.push(`${m}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
      },
      status(res, e, m) {
        checks++;
        const good = e === "4xx" ? res.status >= 400 && res.status < 500 : Array.isArray(e) ? e.includes(res.status) : res.status === e;
        if (!good) msgs.push(`${m}: expected status ${JSON.stringify(e)}, got ${res.status} ${res.text.slice(0, 120)}`);
      },
      envelope(res, m) {
        checks++;
        const j = res.json;
        if (!(j && typeof j.error?.code === "string" && typeof j.error?.message === "string")) msgs.push(`${m}: not {error:{code,message}}: ${res.text.slice(0, 100)}`);
      },
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const guard = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`[${s.id}] scenario exceeded ${SCENARIO_DEADLINE_MS / 1000}s`)), SCENARIO_DEADLINE_MS)));
      await Promise.race([s.run(t), guard]);
    } catch (e) {
      msgs.push(`THREW ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    if (msgs.length === 0) {
      pass++;
      console.log(`PASS ${s.id.padEnd(4)} ${s.title}  (${checks} checks)`);
    } else {
      failed.push(s.id);
      console.log(`FAIL ${s.id.padEnd(4)} ${s.title}`);
      for (const m of msgs) console.log(`       - ${m}`);
      console.log(`       repro: timeout 120 node scripts/contract/queue.ts --only ${s.id}`);
    }
  }
  console.log(`\n${pass}/${order.length} scenarios passed, ${failed.length} failed${failed.length ? `: ${failed.join(", ")}` : ""}`);
  await sql.end({ timeout: 2 });
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
