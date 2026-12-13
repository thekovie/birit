// Golden contract for slice 3 (stage pairing, playback state machine, commands + acks, auto-progression, failure handling, break).
// Spec: docs/plans/mvp.md "Slice 3" (Approach, Review fixes (binding), Decisions S3-D2, Assumptions, Done when) + docs/brief.md s5.3, s7.5, s9.1, s10, s12.10, s21. Table of expectations: docs/contracts/slice-3-stage.md.
// Run: timeout 400 node scripts/contract/stage.ts   (one scenario: --only F4, or a family: --only F*)
// Needs: the app dev server on :3140 against birit_contract with OEMBED_URL=http://localhost:3141/oembed, and `OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs`.
// Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout.
import postgres from "postgres";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const BASE = process.env.CONTRACT_BASE_URL ?? "http://localhost:3140";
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
const inflight = new Set<string>();
let reqSeq = 0;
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
  const tag = `${method} ${path} #${++reqSeq}`;
  inflight.add(tag);
  let r: Response;
  let text: string;
  try {
    r = await fetch(BASE + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(REQUEST_DEADLINE_MS) });
    text = await r.text();
  } finally {
    inflight.delete(tag);
  }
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
async function openSse(scenario: string, path: string, jar: Jar | undefined, after?: number, ip?: string): Promise<Sse> {
  const ac = new AbortController();
  const headers: Record<string, string> = { "X-Forwarded-For": ip ?? newIp() };
  const cookie = jar?.header();
  if (cookie) headers["Cookie"] = cookie;
  const opening = fetch(`${BASE}${path}${after === undefined ? "" : `?after=${after}`}`, { headers, signal: ac.signal });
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



// ---------- slice 3 helpers ----------
const OEMBED = process.env.CONTRACT_OEMBED_STUB ?? "http://localhost:3141";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
/** A fresh 11-char YouTube-shaped id that starts with `label`. */
const labels = new Map<string, string>();
const vid = (label: string) => {
  let id = label;
  while (id.length < 11) id += ALNUM[Math.floor(Math.random() * ALNUM.length)];
  id = id.slice(0, 11);
  labels.set(id, label);
  return id;
};
const labelOf = (videoId: string) => labels.get(videoId) ?? videoId;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const rsvPath = (room: { id: string }) => `/api/rooms/${room.id}/reservations`;
const reserve = (room: Room, jar: Jar, body: Record<string, unknown>, o: Opts = {}) => post(rsvPath(room), { jar, body, ...o });
/** Reserve a pasted video; returns the reservation id. Label doubles as an order marker. */
const reserveOk = async (t: T, room: Room, jar: Jar, label: string, extra: Record<string, unknown> = {}) => {
  const videoId = vid(label);
  const r = await reserve(room, jar, { videoId, ...extra });
  t.status(r, 201, `reserve ${label}`);
  return { id: r.json?.data?.id as string, videoId };
};
const rsvPost = (room: Room, jar: Jar, rid: string, action: string, body: unknown = {}, o: Opts = {}) => post(`${rsvPath(room)}/${rid}/${action}`, { jar, body, ...o });
const hostPost = (room: Room, path: string, body: unknown = {}, o: Opts = {}) => post(`/api/rooms/${room.id}/${path}`, { jar: room.host, body, ...o });
const dbRow = async (id: string) => one(sql`SELECT * FROM reservations WHERE id = ${id}`);
const rstatus = async (id: string) => (await dbRow(id))?.status as string;
const roomRow = async (id: string) => one(sql`SELECT revision::int AS revision, seq::int AS seq, status, settings FROM rooms WHERE id = ${id}`);
const revOf = async (room: { id: string }) => (await roomRow(room.id)).revision as number;
const eventCount = (id: string) => count(sql`SELECT count(*)::int AS n FROM room_events WHERE room_id = ${id}`);
const evTypesAfter = async (id: string, rev: number): Promise<string[]> => (await sql`SELECT event_type FROM room_events WHERE room_id = ${id} AND revision > ${rev} ORDER BY revision`).map((r) => r.event_type as string);
const setSettings = (id: string, patch: Record<string, string | number | boolean>) => sql`UPDATE rooms SET settings = settings || ${sql.json(patch)} WHERE id = ${id}`;
const setStatus = (id: string, status: string) => sql`UPDATE rooms SET status = ${status} WHERE id = ${id}`;
const queueOf = async (room: Room, jar: Jar): Promise<Json[]> => (await snap(room, jar)).json?.data?.queue ?? [];
/** Waiting (PENDING) songs in play order, as labels. */
const pendingOrder = async (room: Room, jar: Jar) => (await queueOf(room, jar)).filter((q) => q.status === "PENDING").map((q) => labelOf(q.videoId)).join("");
const pinnedLabels = async (room: Room) => (await sql`SELECT video_id FROM reservations WHERE room_id = ${room.id} AND pinned_next AND status = 'PENDING'`).map((r) => labelOf(r.video_id as string)).join("");
const pidOf = async (room: Room, jar: Jar): Promise<string> => (await snap(room, jar)).json.data.me.participantId;
const jarWith = (name: string, token: string | undefined) => {
  const j = new Jar();
  if (token) j.cookies.set(name, token);
  return j;
};
const isUuid = (s: unknown) => typeof s === "string" && UUID.test(s);

/** The playback row the way the database holds it (the truth). A room that never used playback has no row: IDLE, run 0. */
const pbRow = async (id: string) => (await one(sql`SELECT * FROM playback WHERE room_id = ${id}`)) ?? { state: "IDLE", run_no: 0, reservation_id: null, retries: 0, break_pending: false, command_id: null, command_kind: null, acked_command_id: null, stage_state: null, lease_expires_at: null, stage_participant_id: null, position_s: 0, duration_s: null };
const runOf = async (room: Room) => (await pbRow(room.id)).run_no as number;
const stateOf = async (room: Room) => (await pbRow(room.id)).state as string;
const currentOf = async (room: Room) => (await pbRow(room.id)).reservation_id as string | null;
const hostSnap = async (room: Room): Promise<Json> => (await snap(room, room.host)).json.data;

// ---------- stage helpers ----------
const stPath = (room: { id: string }, p: string) => `/api/rooms/${room.id}/stage/${p}`;
const stPost = (room: Room, st: Jar, p: string, body: unknown = {}, o: Opts = {}) => post(stPath(room, p), { jar: st, body, ...o });
const rep = (room: Room, st: Jar, body: Record<string, unknown>, o: Opts = {}) => stPost(room, st, "report", body, o);
const stageSnap = (room: Room, st: Jar) => get(stPath(room, "snapshot"), { jar: st });
/** The host asks for a code; the stage redeems it. `jar` lets a test pair in the host's own browser. */
async function pairStage(room: Room, jar: Jar = new Jar()): Promise<{ jar: Jar; code: string; res: Res }> {
  const c = await post(`/api/rooms/${room.id}/stage/pairing`, { jar: room.host, body: {} });
  if (c.status !== 200 && c.status !== 201) throw new Error(`fixture: pairing code ${c.status} ${c.text}`);
  const code = c.json.data.code as string;
  const res = await post("/api/stage/pair", { jar, body: { code } });
  if (res.status !== 200) throw new Error(`fixture: pair ${res.status} ${res.text}`);
  return { jar, code, res };
}
/** A paired stage that has tapped Start: holds the lease. */
async function liveStage(room: Room): Promise<Jar> {
  const { jar } = await pairStage(room);
  const s = await stPost(room, jar, "start");
  if (s.status !== 200) throw new Error(`fixture: stage start ${s.status} ${s.text}`);
  return jar;
}
/** Stage reports loading then playing for the current run; returns the run number. */
async function startPlaying(t: T, room: Room, st: Jar, durationS = 200): Promise<number> {
  const runNo = await runOf(room);
  t.status(await rep(room, st, { kind: "loading", runNo }), 200, "report loading");
  t.status(await rep(room, st, { kind: "playing", runNo, positionS: 0, durationS }), 200, "report playing");
  return runNo;
}
const ended = (room: Room, st: Jar, runNo: number, positionS = 180, o: Opts = {}) => rep(room, st, { kind: "ended", runNo, positionS }, o);
const cmd = (room: Room, kind: string, reservationId: string | null, o: Opts = {}) => hostPost(room, `playback/${kind}`, { reservationId }, o);

// ---------- catalog fixtures (inserted on demand into birit_contract) ----------
interface Song {
  songId: string;
  versionId: string;
  videoId: string;
  altId: string;
  altVideoId: string;
  deadAltId: string;
}
let songSeq = 0;
/** A song with the main version, one PUBLISHED alternative and one UNAVAILABLE alternative. */
async function mkSong(label: string): Promise<Song> {
  const n = ++songSeq;
  const songId = (await one(sql`INSERT INTO songs (title, artist, categories) VALUES (${`${label} ${n}`}, 'Fixture Band', ${["opm"]}) RETURNING id`)).id as string;
  const ver = async (suffix: string, status: string, isDefault: boolean) => {
    const videoId = vid(`${label}${suffix}`);
    return { videoId, id: (await one(sql`INSERT INTO karaoke_versions (song_id, video_id, label, channel, is_default, status, source) VALUES (${songId}, ${videoId}, ${`${suffix} cut`}, 'Fixture Karaoke Channel', ${isDefault}, ${status}, 'seed') RETURNING id`)).id as string };
  };
  const main = await ver("M", "PUBLISHED", true);
  const alt = await ver("A", "PUBLISHED", false);
  const dead = await ver("D", "UNAVAILABLE", false);
  return { songId, versionId: main.id, videoId: main.videoId, altId: alt.id, altVideoId: alt.videoId, deadAltId: dead.id };
}
const versionRow = (id: string) => one(sql`SELECT status, failure_count, last_failure_rooms FROM karaoke_versions WHERE id = ${id}`);
/** Reserve a catalog version for a performer. */
async function reserveVersion(t: T, room: Room, jar: Jar, versionId: string) {
  const r = await reserve(room, jar, { versionId });
  t.status(r, 201, "reserve catalog version");
  return r.json?.data?.id as string;
}
/** Insert a row the way playback would leave it. */
async function seedRow(room: Room, performerId: string, label: string, status: string, round = 0) {
  const [{ seq }] = await sql`UPDATE rooms SET seq = seq + 1 WHERE id = ${room.id} RETURNING seq`;
  const videoId = vid(label);
  const done = ["COMPLETED", "SKIPPED", "FAILED", "CANCELLED"].includes(status);
  const failure = status === "NEEDS_REPLACEMENT" ? sql.json({ code: 100, reason: "seeded" }) : null;
  const [r] = await sql`INSERT INTO reservations (room_id, requester_id, performer_id, video_id, status, title, channel, thumbnail_url, created_seq, round, finished_at, failure)
    VALUES (${room.id}, ${performerId}, ${performerId}, ${videoId}, ${status}, ${"Seeded " + label}, 'Seed Channel', ${"https://i.ytimg.com/vi/" + videoId + "/mqdefault.jpg"}, ${seq}, ${round}, ${done ? new Date() : null}, ${failure}) RETURNING id`;
  return { id: r.id as string, videoId };
}
const roundOf = async (id: string) => (await dbRow(id)).round as number;
/** Status of an SSE endpoint without waiting for events. */
async function sseStatus(scenario: string, path: string, jar: Jar | undefined): Promise<number> {
  const s = await openSse(scenario, path, jar);
  s.close();
  return s.status;
}

// =====================================================================
// P  pairing: POST /api/rooms/[id]/stage/pairing, POST /api/stage/pair
// =====================================================================
sc("P1", "pairing code: 6 digits, ~10 min, hashed at rest, one live per room (new code kills the old)", async (t) => {
  const room = await mkRoom();
  const r = await hostPost(room, "stage/pairing");
  t.status(r, [200, 201], "host asks for a code");
  const { code, expiresAt } = r.json?.data ?? {};
  t.ok(/^\d{6}$/.test(code ?? ""), `code is 6 digits (got ${code})`);
  const ttl = Date.parse(expiresAt) - Date.now();
  t.ok(ttl > 9 * 60_000 && ttl <= 10 * 60_000 + 10_000, `expires in ~10 minutes (got ${Math.round(ttl / 1000)} s)`);
  const rows = await sql`SELECT code_hash, expires_at, used_at FROM stage_pairings WHERE room_id = ${room.id}`;
  t.eq(rows.length, 1, "one live pairing row for the room");
  t.ok(rows[0]?.code_hash !== code && String(rows[0]?.code_hash).length >= 32, "the code is stored as a hash, not in the clear");
  const r2 = await hostPost(room, "stage/pairing");
  t.status(r2, [200, 201], "a second code");
  t.eq((await sql`SELECT 1 FROM stage_pairings WHERE room_id = ${room.id}`).length, 1, "still one live row for the room");
  if (r2.json.data.code !== code) {
    const old = await post("/api/stage/pair", { body: { code } });
    t.status(old, "4xx", "the first code no longer works");
  }
  const ok = await post("/api/stage/pair", { body: { code: r2.json.data.code } });
  t.status(ok, 200, "the newest code works");
  t.eq(ok.json?.data?.roomId, room.id, "pair returns the roomId");
});

sc("P2", "claim: own cookie birit_s_<room> beside the host cookie in the SAME browser; host stays host", async (t) => {
  const room = await mkRoom();
  const before = (await hostSnap(room)).playback;
  t.eq(before?.stage, "none", "before any pairing the stage link is none");
  const hostCookie = room.host.tokenFor(room.id);
  const rev0 = await revOf(room);
  const { jar, res } = await pairStage(room, room.host);
  t.eq(res.json?.data?.roomId, room.id, "returns roomId");
  t.eq(res.setCookies.map((c) => c.split("=")[0]), [`birit_s_${room.id}`], "only the stage cookie is set (host/guest cookie name untouched)");
  t.ok(/httponly/i.test(res.setCookies[0] ?? ""), "stage cookie is HttpOnly");
  t.eq(jar.tokenFor(room.id), hostCookie, "host cookie value unchanged in the shared jar");
  t.ok(jar.cookies.get(`birit_s_${room.id}`) !== hostCookie, "stage token differs from the host token");
  const me = await snap(room, jar);
  t.eq(me.json?.data?.me?.role, "HOST", "the same browser is still the host on host routes");
  t.status(await stageSnap(room, jar), 200, "and the same browser can read the stage snapshot");
  const s = await hostSnap(room);
  t.eq(s.playback?.stage, "paired", "after pairing, before Start: stage link is paired");
  t.ok(!s.participants.some((p: Json) => p.role === "STAGE"), "the stage is not listed among participants");
  t.eq(s.presence, 0, "the stage is not counted as presence");
  const types = await evTypesAfter(room.id, rev0);
  t.ok(types.includes("stage.paired"), `stage.paired event emitted (got ${types})`);
  const stages = await sql`SELECT p.removed_at, c.type FROM participants p JOIN credentials c ON c.participant_id = p.id WHERE p.room_id = ${room.id} AND p.role = 'STAGE'`;
  t.eq(stages.map((x) => [x.removed_at, x.type]), [[null, "STAGE"]], "one live STAGE participant with a STAGE credential");
  const pb = await pbRow(room.id);
  t.eq(pb.lease_expires_at, null, "pairing alone takes no lease (Start does)");
  t.eq(await stateOf(room), "IDLE", "pairing starts nothing");
});

sc("P3", "wrong, expired and used codes all get the same plain refusal; bad formats 4xx", async (t) => {
  const room = await mkRoom();
  const used = (await pairStage(room)).code;
  const again = await post("/api/stage/pair", { body: { code: used } });
  const c2 = await hostPost(room, "stage/pairing");
  const expiredCode = c2.json.data.code as string;
  await sql`UPDATE stage_pairings SET expires_at = now() - interval '1 minute' WHERE room_id = ${room.id}`;
  const expired = await post("/api/stage/pair", { body: { code: expiredCode } });
  const wrong = await post("/api/stage/pair", { body: { code: expiredCode === "123456" ? "654321" : "123456" } });
  for (const [n, r] of [["used", again], ["expired", expired], ["wrong", wrong]] as const) {
    t.status(r, "4xx", `${n} code refused`);
    t.envelope(r, `${n} code`);
  }
  t.eq([again.status, expired.status, wrong.status].every((s) => s === wrong.status), true, "same status for used, expired and wrong");
  t.eq([again.json?.error?.message, expired.json?.error?.message], [wrong.json?.error?.message, wrong.json?.error?.message], "same message: the screen learns nothing about why (plan Approach 3)");
  t.eq([again.json?.error?.code, expired.json?.error?.code], [wrong.json?.error?.code, wrong.json?.error?.code], "same error code");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'STAGE'`), 1, "only the first claim created a stage participant");
  for (const body of [{ code: "12345" }, { code: "1234567" }, { code: "abcdef" }, { code: "12 456" }, { code: 123456 }, { code: null }, {}, { code: "" }, { code: "１２３４５６" }]) {
    const r = await post("/api/stage/pair", { body });
    t.status(r, "4xx", `bad body ${JSON.stringify(body)} refused`);
  }
  t.status(await post("/api/stage/pair", { rawBody: "{nope" }), 400, "malformed JSON 400");
  t.status(await post("/api/stage/pair", { body: { code: "123456" }, origin: "https://evil.example" }), 403, "foreign Origin 403");
});

sc("P4", "pairing is rate limited per address (10/min); a limited address cannot redeem a valid code, which stays valid", async (t) => {
  const room = await mkRoom();
  const ip = newIp();
  const c = await hostPost(room, "stage/pairing");
  const code = c.json.data.code as string;
  const wrong = code === "000000" ? "000001" : "000000";
  const out: number[] = [];
  for (let i = 0; i < 13; i++) out.push((await post("/api/stage/pair", { body: { code: wrong }, ip })).status);
  const first429 = out.indexOf(429);
  t.ok(first429 >= 10 && first429 <= 11, `the 11th (at most 12th) attempt in a minute is 429 (statuses ${out.join(",")})`);
  t.ok(out.slice(0, 10).every((s) => s === out[0] && s !== 429), "the first 10 get the plain refusal");
  const limited = await post("/api/stage/pair", { body: { code }, ip });
  t.status(limited, 429, "valid code from a limited address still 429");
  t.envelope(limited, "429");
  t.eq((await one(sql`SELECT used_at FROM stage_pairings WHERE room_id = ${room.id}`)).used_at, null, "the refused attempt did not consume the code");
  t.status(await post("/api/stage/pair", { body: { code }, ip: newIp() }), 200, "another address can still redeem it");
});

sc("P5", "a new stage replaces the old: old stream gets session.revoked (15 s race), old cookie refused, participant.removed emitted", async (t) => {
  const room = await mkRoom();
  const a = await liveStage(room);
  const aId = (await pbRow(room.id)).stage_participant_id as string;
  const sse = await openSse("P5", stPath(room, "events"), a);
  t.eq(sse.status, 200, "old stage stream open");
  const c = await hostPost(room, "stage/pairing");
  const rev0 = await revOf(room);
  const bJar = new Jar();
  const ev = await raced(sse.waitFor("session.revoked", (f) => f.event === "session.revoked"), () => post("/api/stage/pair", { jar: bJar, body: { code: c.json.data.code } }));
  t.ok(ev, "old stage heard session.revoked");
  sse.close();
  t.status(await stageSnap(room, a), "4xx", "old stage cookie refused on snapshot");
  t.status(await stPost(room, a, "start"), "4xx", "old stage cannot Start again");
  t.status(await stPost(room, a, "heartbeat"), "4xx", "old stage heartbeat refused");
  t.status(await rep(room, a, { kind: "playing", runNo: 0, positionS: 0 }), "4xx", "old stage report refused");
  t.status(await stageSnap(room, bJar), 200, "new stage reads its snapshot");
  const types = await evTypesAfter(room.id, rev0);
  t.ok(types.includes("participant.removed") && types.includes("stage.paired"), `events participant.removed + stage.paired (got ${types})`);
  t.ok(types.indexOf("participant.removed") < types.indexOf("stage.paired"), "removal is announced before the new pairing");
  const removed = await sql`SELECT payload FROM room_events WHERE room_id = ${room.id} AND revision > ${rev0} AND event_type = 'participant.removed'`;
  t.eq(removed.map((r) => r.payload?.participantId), [aId], "removed event names the OLD stage participant");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'STAGE' AND removed_at IS NULL`), 1, "exactly one live stage participant");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM credentials WHERE participant_id = ${aId} AND revoked_at IS NULL`), 0, "old credential revoked");
  t.eq((await hostSnap(room)).playback?.stage, "paired", "new stage is paired, not connected, until it taps Start");
});

sc("P6", "two parallel claims of one code: exactly one wins", async (t) => {
  const room = await mkRoom();
  const c = await hostPost(room, "stage/pairing");
  const code = c.json.data.code;
  const rs = await Promise.all([1, 2, 3].map(() => post("/api/stage/pair", { body: { code } })));
  t.eq(rs.filter((r) => r.status === 200).length, 1, `exactly one 200 (got ${rs.map((r) => r.status)})`);
  t.ok(rs.filter((r) => r.status !== 200).every((r) => r.status >= 400 && r.status < 500), "the others are 4xx");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'STAGE' AND removed_at IS NULL`), 1, "one live stage participant");
});

sc("P7", "closed room: code cannot be redeemed", async (t) => {
  const room = await mkRoom();
  const c = await hostPost(room, "stage/pairing");
  await setStatus(room.id, "CLOSED");
  t.status(await post("/api/stage/pair", { body: { code: c.json.data.code } }), "4xx", "claim in a CLOSED room refused");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'STAGE'`), 0, "no stage participant created");
});

// =====================================================================
// A  access: who may call what
// =====================================================================
sc("A1", "host-only routes (pairing, skip, restart, pause, resume, break, resume-break, retry, drop): guest, pending guest, stage, nobody and foreign-room callers refused; nothing changes", async (t) => {
  const room = await mkRoom({}, "Host Ana");
  await setSettings(room.id, { guestApproval: true });
  const guest = await mkGuest(room, "Gus");
  await post(`/api/rooms/${room.id}/participants/${guest.pid}/approve`, { jar: room.host });
  const pending = await mkGuest(room, "Pen");
  const st = await liveStage(room);
  const mine = await reserveOk(t, room, guest.jar, "A1");
  t.eq(await stateOf(room), "CALLED", "song is CALLED (fixture)");
  const other = await mkRoom();
  const strangerStage = await liveStage(other);
  const paths: [string, Json][] = [
    ["stage/pairing", {}],
    ["playback/skip", { reservationId: mine.id }],
    ["playback/restart", { reservationId: mine.id }],
    ["playback/pause", { reservationId: mine.id }],
    ["playback/resume", { reservationId: mine.id }],
    ["playback/break", {}],
    ["playback/resume-break", {}],
    [`reservations/${mine.id}/retry`, {}],
    [`reservations/${mine.id}/drop`, {}],
  ];
  const rev0 = await revOf(room);
  const pbBefore = JSON.stringify(await pbRow(room.id));
  const rowBefore = JSON.stringify(await dbRow(mine.id));
  const callers: [string, Jar | undefined, number[]][] = [
    ["approved guest", guest.jar, [403]],
    ["pending guest", pending.jar, [403]],
    ["stage cookie", st, [401, 403, 404]],
    ["no cookie", new Jar(), [401, 403, 404]],
    ["another room's stage", strangerStage, [401, 403, 404]],
  ];
  for (const [p, body] of paths)
    for (const [who, jar, statuses] of callers) {
      const r = await post(`/api/rooms/${room.id}/${p}`, { jar, body });
      t.status(r, statuses, `${who} -> POST ${p}`);
      t.envelope(r, `${who} -> ${p}`);
    }
  for (const [p, body] of paths) {
    t.status(await post(`/api/rooms/${room.id}/${p}`, { jar: room.host, body, origin: "https://evil.example" }), 403, `foreign Origin on ${p}`);
    if (p !== "stage/pairing") t.status(await post(`/api/rooms/${room.id}/${p}`, { jar: room.host, body, idem: null }), "4xx", `missing Idempotency-Key on ${p}`);
  }
  t.eq(await revOf(room), rev0, "no revision bump from any refusal");
  t.eq(JSON.stringify(await pbRow(room.id)), pbBefore, "playback row untouched");
  t.eq(JSON.stringify(await dbRow(mine.id)), rowBefore, "reservation untouched");
});

sc("A2", "stage-only routes: host, guest, nobody, planted foreign tokens, another room's stage all refused; nothing changes", async (t) => {
  const room = await mkRoom();
  const guest = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const mine = await reserveOk(t, room, guest.jar, "A2");
  const run = await runOf(room);
  const other = await mkRoom();
  const strangerStage = await liveStage(other);
  const sName = `birit_s_${room.id}`;
  const callers: [string, Jar][] = [
    ["host (host cookie only)", room.host],
    ["guest cookie only", guest.jar],
    ["no cookie", new Jar()],
    ["host token planted as the stage cookie", jarWith(sName, room.host.tokenFor(room.id))],
    ["guest token planted as the stage cookie", jarWith(sName, guest.token)],
    ["other room's stage token planted", jarWith(sName, strangerStage.cookies.get(`birit_s_${other.id}`))],
    ["other room's stage cookie unplanted", strangerStage],
  ];
  const posts: [string, Json][] = [
    ["start", {}],
    ["report", { kind: "ended", runNo: run, positionS: 10 }],
    ["position", { runNo: run, positionS: 5 }],
    ["heartbeat", {}],
    ["ack", { commandId: crypto.randomUUID() }],
  ];
  const rev0 = await revOf(room);
  const pbBefore = JSON.stringify(await pbRow(room.id));
  for (const [who, jar] of callers) {
    for (const [p, body] of posts) {
      const r = await stPost(room, jar, p, body);
      t.status(r, [401, 403, 404], `${who} -> POST stage/${p}`);
      t.envelope(r, `${who} -> stage/${p}`);
    }
    t.status(await stageSnap(room, jar), [401, 403, 404], `${who} -> GET stage/snapshot`);
    t.ok([401, 403, 404].includes(await sseStatus("A2", stPath(room, "events"), jar)), `${who} -> GET stage/events refused`);
  }
  t.status(await snap(room, st), [401, 403, 404], "the stage's own jar is no guest/host");
  t.eq(await revOf(room), rev0, "no revision change from refusals");
  t.eq(JSON.stringify(await pbRow(room.id)), pbBefore, "playback row untouched");
  t.eq(await rstatus(mine.id), "CALLED", "song untouched");
});

sc("A5", "a STAGE credential presented under the phone cookie name (birit_r_<room>) is refused on phone routes: snapshot, reserve, host commands, songbook", async (t) => {
  const room = await mkRoom();
  const guest = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const mine = await reserveOk(t, room, guest.jar, "A5");
  const asPhone = jarWith(`birit_r_${room.id}`, st.cookies.get(`birit_s_${room.id}`));
  const snapRes = await snap(room, asPhone);
  t.status(snapRes, [401, 403, 404], "full room snapshot (participants, ids, queue owners) refused to the stage credential (plan Approach 2: requireStage reads only its cookie; brief s5.3 separate authentication)");
  t.ok(!snapRes.text.includes(guest.pid), "and no guest id leaks in whatever answer it gets");
  t.status(await reserve(room, asPhone, { videoId: vid("A5x") }), [401, 403, 404], "reserve refused");
  t.status(await post(`/api/rooms/${room.id}/playback/skip`, { jar: asPhone, body: { reservationId: mine.id } }), [401, 403, 404], "skip refused");
  t.status(await get(`/api/rooms/${room.id}/songbook`, { jar: asPhone }), [401, 403, 404], "songbook refused");
  t.eq(await rstatus(mine.id), "CALLED", "nothing changed");
});

sc("A3", "stage routes need Idempotency-Key + same Origin (start, report, ack); position and heartbeat are plain", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  await reserveOk(t, room, g.jar, "A3");
  const run = await runOf(room);
  const rev0 = await revOf(room);
  for (const [p, body] of [["start", {}], ["report", { kind: "loading", runNo: run }], ["ack", { commandId: crypto.randomUUID() }]] as [string, Json][]) {
    t.status(await stPost(room, st, p, body, { origin: "https://evil.example" }), 403, `foreign Origin on stage/${p}`);
    t.status(await stPost(room, st, p, body, { idem: null }), "4xx", `missing key on stage/${p}`);
  }
  t.status(await stPost(room, st, "report", { kind: "loading", runNo: run }, { rawBody: "{bad" }), 400, "malformed JSON 400");
  t.eq(await revOf(room), rev0, "nothing changed");
  t.eq(await stateOf(room), "CALLED", "still CALLED (a refused loading report did not apply)");
  t.status(await stPost(room, st, "heartbeat"), 200, "heartbeat works");
  t.status(await stPost(room, st, "heartbeat", {}, { idem: null }), 200, "heartbeat needs no key (plain guarded update, plan Approach 4)");
});

sc("A4", "closed room: stage and host commands cannot move playback", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "A4a");
  await reserveOk(t, room, g.jar, "A4b");
  const run = await startPlaying(t, room, st);
  await setStatus(room.id, "CLOSED");
  const rev0 = await revOf(room);
  const r1 = await ended(room, st, run);
  t.ok(r1.status >= 400 || r1.json?.data?.applied === false, `ended in a CLOSED room does nothing (got ${r1.status} ${r1.text.slice(0, 80)})`);
  const r2 = await cmd(room, "skip", a.id);
  t.ok(r2.status >= 400 || r2.json?.data?.applied === false, `skip in a CLOSED room does nothing (got ${r2.status})`);
  t.eq(await rstatus(a.id), "PLAYING", "song untouched");
  t.eq(await revOf(room), rev0, "no revision change");
});

// =====================================================================
// S  stage routes: start, heartbeat, position, snapshot, stream
// =====================================================================
sc("S1", "start: takes the 45 s lease, emits stage.connected, link connected for everyone; heartbeat renews with no revision/event", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const { jar: st } = await pairStage(room);
  await reserveOk(t, room, g.jar, "S1");
  const run0 = await runOf(room);
  const pre = [await rep(room, st, { kind: "loading", runNo: run0 }), await rep(room, st, { kind: "ended", runNo: run0, positionS: 1 }), await stPost(room, st, "heartbeat"), await stPost(room, st, "ack", { commandId: crypto.randomUUID() })];
  t.ok(pre.slice(0, 2).every((r) => r.status >= 400 || r.json?.data?.applied === false), `a paired stage that has not tapped Start cannot drive playback (got ${pre.slice(0, 2).map((r) => r.status)})`);
  t.ok(pre[2].status >= 400 || pre[2].json?.data?.connected === false, "its heartbeat does not take the lease");
  t.eq([(await pbRow(room.id)).lease_expires_at, await stateOf(room)], [null, "IDLE"], "no lease, nothing called, nothing moved");
  const rev0 = await revOf(room);
  const s = await stPost(room, st, "start");
  t.status(s, 200, "start");
  t.eq(s.json?.data?.connected, true, "start says connected");
  const pb = await pbRow(room.id);
  const lease = Date.parse(pb.lease_expires_at) - Date.now();
  t.ok(lease > 30_000 && lease <= 46_000, `lease is 45 s (got ${Math.round(lease / 1000)} s)`);
  t.ok(pb.stage_participant_id, "stage participant recorded on playback");
  const types = await evTypesAfter(room.id, rev0);
  t.ok(types.includes("stage.connected"), `stage.connected emitted (got ${types})`);
  for (const [who, jar] of [["host", room.host], ["guest", g.jar]] as const) t.eq((await snap(room, jar)).json.data.playback?.stage, "connected", `${who} sees stage connected`);
  const again = await stPost(room, st, "start");
  t.status(again, 200, "Start again on page load is fine");
  t.eq(await stateOf(room), "CALLED", "Start with a song waiting calls it (a second Start changes nothing)");
  await sql`UPDATE playback SET lease_expires_at = now() + interval '5 seconds' WHERE room_id = ${room.id}`;
  const rev1 = await revOf(room);
  const ev1 = await eventCount(room.id);
  const hb = await stPost(room, st, "heartbeat");
  t.status(hb, 200, "heartbeat");
  t.eq(hb.json?.data?.connected, true, "heartbeat reports connected");
  const lease2 = Date.parse((await pbRow(room.id)).lease_expires_at) - Date.now();
  t.ok(lease2 > 30_000, `lease renewed to ~45 s (got ${Math.round(lease2 / 1000)} s)`);
  t.eq(await revOf(room), rev1, "heartbeat: no revision bump");
  t.eq(await eventCount(room.id), ev1, "heartbeat: no event");
});

sc("S2", "position: guarded plain update (no revision, no event); stale run and wrong state ignored; bad values 4xx", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  await reserveOk(t, room, g.jar, "S2");
  const pos = (body: Json) => stPost(room, st, "position", body);
  const run = await runOf(room);
  const early = await pos({ runNo: run, positionS: 12 });
  t.ok(early.status === 200 && early.json?.data?.saved !== true && early.json?.data?.applied !== true, "position while CALLED is not saved");
  await startPlaying(t, room, st);
  const rev0 = await revOf(room);
  const ev0 = await eventCount(room.id);
  const ok1 = await pos({ runNo: run, positionS: 77.5, durationS: 240 });
  t.status(ok1, 200, "position during PLAYING");
  const row = await pbRow(room.id);
  t.eq([row.position_s, row.duration_s], [77.5, 240], "position and duration stored");
  t.eq(await revOf(room), rev0, "no revision bump");
  t.eq(await eventCount(room.id), ev0, "no event");
  const pb = (await hostSnap(room)).playback;
  t.eq([pb?.positionS, pb?.durationS], [77.5, 240], "the snapshot shows the stored position");
  t.ok(typeof pb?.positionAt === "number" && Math.abs(pb.positionAt - Date.now()) < 15_000, "positionAt is epoch ms and fresh");
  const stale = await pos({ runNo: run + 7, positionS: 5 });
  t.status(stale, 200, "stale run position is a 200 no-op");
  t.eq((await pbRow(room.id)).position_s, 77.5, "stale position not applied");
  for (const body of [{ runNo: run, positionS: -1 }, { runNo: run, positionS: "x" }, { runNo: "x", positionS: 1 }, { positionS: 1 }, { runNo: run }, { runNo: run, positionS: 1e9 }]) t.status(await pos(body), "4xx", `bad body ${JSON.stringify(body)}`);
  t.eq((await pbRow(room.id)).position_s, 77.5, "bad bodies change nothing");
});

sc("S3", "stage snapshot: only what the screen draws; no participant ids, no failure detail, STAGE not counted", async (t) => {
  const room = await mkRoom();
  await setSettings(room.id, { countdownS: 7 });
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const a = await reserveOk(t, room, ann.jar, "S3a");
  const b = await reserveOk(t, room, bob.jar, "S3b");
  await reserveOk(t, room, bob.jar, "S3c");
  const hostPid = await pidOf(room, room.host);
  const res = await stageSnap(room, st);
  t.status(res, 200, "stage snapshot");
  const d = res.json?.data ?? {};
  for (const k of ["room", "connected", "countdownS", "serverNow", "playback", "current", "next", "queueCount"]) t.ok(k in d, `has ${k}`);
  t.eq([d.room?.id, typeof d.room?.name, d.room?.code, d.room?.status], [room.id, "string", room.code, "OPEN"], "room id, name, code, status");
  t.eq(d.countdownS, 7, "countdownS from the room setting");
  t.ok(Math.abs(d.serverNow - Date.now()) < 15_000, "serverNow is epoch ms");
  t.eq(d.current?.performerName, "Ann", "current performer");
  t.eq(d.current?.videoId, a.videoId, "current video id");
  t.ok(typeof d.current?.title === "string", "current title");
  t.eq(d.next?.performerName, "Bob", "next performer");
  t.eq(d.queueCount, 2, "queue count = songs still waiting");
  t.eq(d.playback?.state, "CALLED", "playback state");
  t.eq(d.playback?.reservationId, a.id, "playback.reservationId = current");
  t.eq(d.connected, 0, "nobody is connected by stream: STAGE not counted");
  const leaks = [ann.pid, bob.pid, hostPid, ann.token, bob.token, ann.recovery, room.hostRecovery, b.id].filter((x) => res.text.includes(x));
  t.eq(leaks.length, 0, "no participant ids, tokens, recovery codes or waiting reservation ids");
  for (const k of ["failure", "stageState", "failureReason", "participants", "queue", "mine", "me", "settings"]) t.ok(!(k in d), `stage snapshot has no ${k}`);
  const sse = await openSse("S3", stPath(room, "events"), st);
  const gsse = await openSse("S3", `/api/rooms/${room.id}/events`, ann.jar);
  await sleep(1500);
  const d2 = (await stageSnap(room, st)).json?.data;
  t.eq(d2.connected, 1, "one guest stream open = connected 1 (stage stream excluded)");
  sse.close();
  gsse.close();
});

sc("S4", "stage stream: payload-free change events, head-count presence, no participant ids (15 s race)", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const sse = await openSse("S4", stPath(room, "events"), st);
  t.eq(sse.status, 200, "stage stream opens");
  const ev = await raced(sse.waitFor("a change after the guest reserves", (f) => f.event === "change"), () => reserve(room, g.jar, { videoId: vid("S4") }));
  t.ok(ev, "stage hears the change");
  const gs = await raced(sse.waitFor("presence count 1", (f) => f.event === "presence" && f.json?.count === 1), async () => {
    const gsse = await openSse("S4", `/api/rooms/${room.id}/events`, g.jar);
    setTimeout(() => gsse.close(), 3000).unref();
  });
  t.eq(Object.keys(gs.json ?? {}), ["count"], "presence carries a head count only");
  const text = sse.frames.map((f) => f.data).join("\n");
  t.eq([g.pid, await pidOf(room, room.host)].filter((p) => text.includes(p)).length, 0, "no participant id anywhere in the stage stream");
  for (const f of sse.frames.filter((f) => f.event === "change")) t.ok(!f.json?.payload || Object.keys(f.json.payload).length === 0, `change frame ${f.json?.type} carries no payload`);
  sse.close();
});

sc("S5", "the stage stream is exempt from the per-address cap: with the address full of phone streams (64), the TV on the same Wi-Fi still connects", async (t) => {
  const room = await mkRoom();
  const st = await liveStage(room);
  const ip = newIp();
  const open: Sse[] = [];
  try {
    for (let i = 0; i < 16; i++) {
      const g = await mkGuest(room, `Cap${i}`);
      for (let k = 0; k < 4; k++) open.push(await openSse("S5", `/api/rooms/${room.id}/events`, g.jar, undefined, ip));
    }
    t.eq(open.map((s) => s.status).filter((x) => x !== 200).length, 0, "64 phone streams from one address all open");
    const extra = await mkGuest(room, "Cap-extra");
    const over = await openSse("S5", `/api/rooms/${room.id}/events`, extra.jar, undefined, ip);
    t.eq(over.status, 503, "the 65th phone stream from that address is refused (cap)");
    over.close();
    const stage = await openSse("S5", stPath(room, "events"), st, undefined, ip);
    t.eq(stage.status, 200, "the stage stream from the same address still opens (plan Approach 2: stream subscribe skips the per-address cap for STAGE)");
    stage.close();
  } finally {
    open.forEach((s) => s.close());
  }
});

// =====================================================================
// C  coordinator: auto-progression, announced-next pin, stale / duplicate reports
// =====================================================================
sc("C1", "no stage / paired-only stage: nothing is CALLED; Start calls the head and pins the next", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const a = await reserveOk(t, room, ann.jar, "C1a");
  const b = await reserveOk(t, room, bob.jar, "C1b");
  await reserveOk(t, room, ann.jar, "C1c");
  t.eq(await stateOf(room), "IDLE", "no stage: IDLE");
  t.eq([await rstatus(a.id), await rstatus(b.id)], ["PENDING", "PENDING"], "no stage: nothing CALLED");
  t.eq((await hostSnap(room)).playback?.state, "IDLE", "host snapshot playback IDLE");
  const { jar: st } = await pairStage(room);
  await reserveOk(t, room, bob.jar, "C1d");
  t.eq(await stateOf(room), "IDLE", "paired but not started: still nothing CALLED");
  t.eq(await rstatus(a.id), "PENDING", "head still PENDING");
  const rev0 = await revOf(room);
  t.status(await stPost(room, st, "start"), 200, "Start");
  t.eq(await rstatus(a.id), "CALLED", "Start calls the head of the queue");
  const pb = await pbRow(room.id);
  t.eq([pb.state, pb.reservation_id, pb.run_no >= 1], ["CALLED", a.id, true], "playback CALLED on the head, runNo advanced");
  t.eq(await rstatus(b.id), "PENDING", "second still waiting");
  t.eq(await pinnedLabels(room), "C1b", "the new head of what remains is the announced next (pinned)");
  const q = await queueOf(room, ann.jar);
  t.eq(q[0]?.id, a.id, "CALLED song leads the snapshot queue");
  t.eq(q.find((x) => x.id === b.id)?.pinnedNext, true, "snapshot shows pinnedNext");
  const types = await evTypesAfter(room.id, rev0);
  t.ok(types.includes("stage.connected"), `stage.connected (got ${types})`);
});

sc("C2", "idle + live stage: a reservation is CALLED at once; later reservations do not disturb the current song", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  await liveStage(room);
  const run0 = await runOf(room);
  const a = await reserveOk(t, room, ann.jar, "C2a");
  t.eq(await rstatus(a.id), "CALLED", "first reservation is CALLED immediately");
  t.eq(await runOf(room), run0 + 1, "runNo advanced by one");
  t.eq(await currentOf(room), a.id, "playback points at it");
  const run1 = await runOf(room);
  await reserveOk(t, room, bob.jar, "C2b");
  await reserveOk(t, room, ann.jar, "C2c");
  t.eq([await currentOf(room), await runOf(room), await stateOf(room)], [a.id, run1, "CALLED"], "later reservations leave the current song and run alone");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status IN ('CALLED','PLAYING')`), 1, "exactly one active song");
});

sc("C3", "pin = announced next: set at CALLED, kept when a newcomer who would outrank it reserves, cleared when it is called; host never involved", async (t) => {
  const room = await mkRoom();
  const [mig, kov] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie")];
  const st = await liveStage(room);
  const m1 = await reserveOk(t, room, mig.jar, "M1");
  t.eq(await rstatus(m1.id), "CALLED", "M1 CALLED");
  await reserveOk(t, room, mig.jar, "M2");
  t.eq(await pinnedLabels(room), "M2", "first arrival while a song is CALLED is pinned (announced next)");
  await reserveOk(t, room, mig.jar, "M3");
  await reserveOk(t, room, kov.jar, "K1");
  t.eq(await pendingOrder(room, mig.jar), "M2K1M3", "fair order would put Kovie's first song ahead of Miguel's 2nd, but the announced M2 stays first (brief s9.1)");
  t.eq(await pinnedLabels(room), "M2", "still exactly M2 pinned");
  const run = await startPlaying(t, room, st);
  t.eq(await pendingOrder(room, mig.jar), "M2K1M3", "PLAYING does not reorder");
  t.status(await ended(room, st, run), 200, "ended M1 (stage only: no host request involved)");
  t.eq(await rstatus(m1.id), "COMPLETED", "M1 COMPLETED");
  t.ok((await dbRow(m1.id)).finished_at, "finished_at set");
  const cur = await currentOf(room);
  t.eq(labelOf((await dbRow(cur!)).video_id), "M2", "the pinned M2 is now CALLED");
  t.eq((await dbRow(cur!)).pinned_next, false, "its pin is cleared when it is called");
  t.eq(await pinnedLabels(room), "K1", "the new head of the rest is the announced next");
  t.eq(await runOf(room), run + 1, "runNo advanced for the new run");
});

sc("C4", "first arrival while PLAYING (and while PAUSED) gets pinned; a second arrival does not", async (t) => {
  const room = await mkRoom();
  const [ann, bob, cy] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob"), await mkGuest(room, "Cy")];
  const st = await liveStage(room);
  await reserveOk(t, room, ann.jar, "P1");
  const run = await startPlaying(t, room, st);
  t.eq(await pinnedLabels(room), "", "nothing waiting yet, nothing pinned");
  await reserveOk(t, room, bob.jar, "P2");
  t.eq(await pinnedLabels(room), "P2", "first arrival during PLAYING is pinned");
  await reserveOk(t, room, cy.jar, "P3");
  t.eq(await pinnedLabels(room), "P2", "only one pin");
  t.status(await rep(room, st, { kind: "paused", runNo: run, positionS: 30 }), 200, "pause (player-initiated)");
  await reserveOk(t, room, ann.jar, "P4");
  t.eq(await pinnedLabels(room), "P2", "PAUSED keeps the pin on P2");
});

sc("C5", "cancel of the pinned song re-pins the new head; removing its performer re-pins too", async (t) => {
  const room = await mkRoom();
  const [mig, kov, raf] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie"), await mkGuest(room, "Rafa")];
  await liveStage(room);
  await reserveOk(t, room, mig.jar, "N1");
  const n2 = await reserveOk(t, room, kov.jar, "N2");
  await reserveOk(t, room, raf.jar, "N3");
  await reserveOk(t, room, mig.jar, "N4");
  t.eq(await pinnedLabels(room), "N2", "N2 is the announced next");
  t.status(await rsvPost(room, kov.jar, n2.id, "cancel"), 200, "Kovie cancels the pinned song");
  const pend = (await queueOf(room, mig.jar)).filter((q) => q.status === "PENDING");
  t.eq(await pinnedLabels(room), labelOf(pend[0]?.videoId), "the new head of the order is pinned");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "exactly one pinned row");
  const owner = [mig, kov, raf].find((g) => g.pid === pend[0]?.performerId)!;
  t.status(await post(`/api/rooms/${room.id}/participants/${owner.pid}/remove`, { jar: room.host }), 200, "host removes the performer of the pinned song");
  const after = (await queueOf(room, kov.jar)).filter((q) => q.status === "PENDING");
  if (after.length) t.eq(await pinnedLabels(room), labelOf(after[0].videoId), "removing the pinned performer re-pins the new head");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), after.length ? 1 : 0, "one pinned row, none when nothing waits");

});

sc("C6", "ended: COMPLETED + next CALLED; empty queue -> IDLE and a later reservation is called; duplicate/replayed ended is a no-op", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const a = await reserveOk(t, room, ann.jar, "E1");
  const b = await reserveOk(t, room, bob.jar, "E2");
  const run = await startPlaying(t, room, st);
  const key1 = key();
  const e1 = await ended(room, st, run, 180, { idem: key1 });
  t.status(e1, 200, "ended");
  t.eq([await rstatus(a.id), await rstatus(b.id)], ["COMPLETED", "CALLED"], "A COMPLETED, B CALLED");
  const rev1 = await revOf(room);
  const ev1 = await eventCount(room.id);
  const run1 = await runOf(room);
  const e2 = await ended(room, st, run);
  t.status(e2, 200, "duplicate ended (same runNo, new key) is a 200");
  const e3 = await ended(room, st, run, 180, { idem: key1 });
  t.status(e3, [200, 201], "same-key replay of ended");
  t.eq(e3.json?.data, e1.json?.data, "replay returns the first answer");
  t.eq([await rstatus(a.id), await rstatus(b.id), await runOf(room), await revOf(room), await eventCount(room.id)], ["COMPLETED", "CALLED", run1, rev1, ev1], "duplicates change nothing: B still CALLED, same run, no revision, no event");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status = 'COMPLETED'`), 1, "only one song completed");
  const run2 = await startPlaying(t, room, st);
  t.status(await ended(room, st, run2), 200, "ended B (queue now empty)");
  t.eq([await stateOf(room), await currentOf(room)], ["IDLE", null], "empty queue: IDLE with no current song");
  const run3 = await runOf(room);
  t.status(await ended(room, st, run2), 200, "duplicate ended after IDLE");
  t.eq([await stateOf(room), await runOf(room)], ["IDLE", run3], "still IDLE, no new run");
  const c = await reserveOk(t, room, ann.jar, "E3");
  t.eq(await rstatus(c.id), "CALLED", "a later reservation is called straight away");
  t.eq(await runOf(room), run3 + 1, "new run");
  t.status(await rep(room, st, { kind: "ended", runNo: await runOf(room) }), "4xx", "ended without positionS refused (plan fix 6)");
});

sc("C7", "stale runNo (older, newer, negative) on every kind is a 200 no-op: no state, revision or event change", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "C7a");
  await reserveOk(t, room, g.jar, "C7b");
  const run = await startPlaying(t, room, st);
  const pbBefore = JSON.stringify(await pbRow(room.id));
  const rev0 = await revOf(room);
  const ev0 = await eventCount(room.id);
  for (const bad of [run - 1, run + 1, run + 100, -1]) {
    for (const body of [
      { kind: "ended", runNo: bad, positionS: 10 },
      { kind: "error", runNo: bad, code: 100 },
      { kind: "error", runNo: bad, code: 5 },
      { kind: "paused", runNo: bad, positionS: 10 },
      { kind: "playing", runNo: bad },
      { kind: "loading", runNo: bad },
      { kind: "needs_tap", runNo: bad },
      { kind: "config_error", runNo: bad },
      { kind: "player_error", runNo: bad },
    ]) {
      const r = await rep(room, st, body);
      t.status(r, 200, `${body.kind} with runNo ${bad}`);
      t.eq(r.json?.data?.applied, false, `${body.kind}/${bad} not applied`);
    }
  }
  t.eq(JSON.stringify(await pbRow(room.id)), pbBefore, "playback row untouched");
  t.eq([await revOf(room), await eventCount(room.id)], [rev0, ev0], "no revision/event");
  t.eq(await rstatus(a.id), "PLAYING", "song still PLAYING");
});

sc("C8", "player reports: loading -> LOADING, playing -> PLAYING (+duration), player-initiated paused/playing carry no command; unknown kinds/bodies 4xx", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "C8");
  const run = await runOf(room);
  t.status(await rep(room, st, { kind: "loading", runNo: run }), 200, "loading");
  t.eq(await stateOf(room), "LOADING", "LOADING after the stage starts loading");
  t.eq(await rstatus(a.id), "CALLED", "reservation still CALLED while loading");
  t.status(await rep(room, st, { kind: "playing", runNo: run, positionS: 0, durationS: 213 }), 200, "playing");
  t.eq([await stateOf(room), await rstatus(a.id)], ["PLAYING", "PLAYING"], "playback and reservation PLAYING");
  const pb = (await hostSnap(room)).playback;
  t.eq([pb.state, pb.durationS, pb.reservationId, pb.runNo], ["PLAYING", 213, a.id, run], "snapshot playback fields");
  t.eq(pb.commandId, null, "no command so far");
  t.status(await rep(room, st, { kind: "paused", runNo: run, positionS: 42 }), 200, "player-initiated pause");
  const p2 = (await hostSnap(room)).playback;
  t.eq([p2.state, p2.positionS, p2.commandId, await rstatus(a.id)], ["PAUSED", 42, null, "PLAYING"], "PAUSED at 42 s, no command id, reservation stays PLAYING");
  t.status(await rep(room, st, { kind: "playing", runNo: run, positionS: 42 }), 200, "player-initiated resume");
  t.eq(await stateOf(room), "PLAYING", "PLAYING again");
  for (const body of [{ runNo: run }, { kind: "nope", runNo: run }, { kind: "paused", runNo: run }, { kind: "paused", runNo: run, positionS: -3 }, { kind: "playing", runNo: "1" }, { kind: "error", runNo: run }, { kind: "error", runNo: run, code: "boom" }, { kind: "error", runNo: run, code: 1.5 }, { kind: "playing", runNo: run, positionS: "a" }]) {
    t.status(await rep(room, st, body), "4xx", `bad body ${JSON.stringify(body)}`);
  }
  t.eq(await stateOf(room), "PLAYING", "bad bodies changed nothing");
});

sc("C9", "race: 4 guests reserve at once on an idle live stage -> exactly one CALLED, one run, one pin", async (t) => {
  const room = await mkRoom();
  const gs = [await mkGuest(room, "G1"), await mkGuest(room, "G2"), await mkGuest(room, "G3"), await mkGuest(room, "G4")];
  await liveStage(room);
  const run0 = await runOf(room);
  const rs = await Promise.all(gs.map((g, i) => reserve(room, g.jar, { videoId: vid(`R${i}`) })));
  t.eq(rs.map((r) => r.status), [201, 201, 201, 201], "all reserved");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status = 'CALLED'`), 1, "exactly one CALLED");
  t.eq(await runOf(room), run0 + 1, "one run started");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "exactly one announced next");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING'`), 3, "three waiting");
});

sc("C10", "race: two parallel ended for the same run -> one song completed, one next call", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const ids = [];
  for (const l of ["D1", "D2", "D3"]) ids.push((await reserveOk(t, room, g.jar, l)).id);
  const run = await startPlaying(t, room, st);
  const rs = await Promise.all([ended(room, st, run), ended(room, st, run), ended(room, st, run)]);
  t.ok(rs.every((r) => r.status === 200), `all 200 (got ${rs.map((r) => r.status)})`);
  t.eq(await Promise.all(ids.map(rstatus)), ["COMPLETED", "CALLED", "PENDING"], "exactly one completed, next one CALLED, third untouched");
  t.eq(await runOf(room), run + 1, "exactly one new run");
});

sc("C11", "host reorder (play-next on a non-head song) leaves exactly one pin, on the chosen song; current song untouched", async (t) => {
  const room = await mkRoom();
  const [ann, bob, cy] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob"), await mkGuest(room, "Cy")];
  const st = await liveStage(room);
  await reserveOk(t, room, ann.jar, "O1");
  await reserveOk(t, room, bob.jar, "O2");
  const o3 = await reserveOk(t, room, cy.jar, "O3");
  await startPlaying(t, room, st);
  t.eq(await pinnedLabels(room), "O2", "O2 announced");
  const cur = await currentOf(room);
  t.status(await rsvPost(room, room.host, o3.id, "play-next"), 200, "host plays O3 next");
  t.eq(await pinnedLabels(room), "O3", "exactly one pin, now on O3");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "one pinned row");
  t.eq([await currentOf(room), await stateOf(room)], [cur, "PLAYING"], "current song undisturbed");
});

sc("C12", "removing a guest whose song is CALLED/PLAYING lets it finish; their waiting songs are cancelled", async (t) => {
  const room = await mkRoom();
  const [mig, kov] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie")];
  const st = await liveStage(room);
  const m1 = await reserveOk(t, room, mig.jar, "Q1");
  const m2 = await reserveOk(t, room, mig.jar, "Q2");
  const k1 = await reserveOk(t, room, kov.jar, "Q3");
  const run = await startPlaying(t, room, st);
  t.status(await post(`/api/rooms/${room.id}/participants/${mig.pid}/remove`, { jar: room.host }), 200, "remove Miguel mid-song");
  t.eq([await rstatus(m1.id), await rstatus(m2.id)], ["PLAYING", "CANCELLED"], "his playing song continues, his waiting song is cancelled");
  t.eq(await stateOf(room), "PLAYING", "playback undisturbed");
  t.eq(await pinnedLabels(room), "Q3", "pin moves to what is left");
  t.status(await ended(room, st, run), 200, "ended");
  t.eq(await rstatus(k1.id), "CALLED", "Kovie's song follows");
});

// =====================================================================
// K  host commands: skip, restart, pause, resume + stage ack
// =====================================================================
sc("K1", "skip: current song SKIPPED, next CALLED, fresh command id + playback.command event; works in CALLED and PLAYING", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const a = await reserveOk(t, room, ann.jar, "K1a");
  const b = await reserveOk(t, room, bob.jar, "K1b");
  const c = await reserveOk(t, room, ann.jar, "K1c");
  const rev0 = await revOf(room);
  const run0 = await runOf(room);
  const s1 = await cmd(room, "skip", a.id);
  t.status(s1, 200, "skip while CALLED (Skip is on in CALLED)");
  t.eq(s1.json?.data?.applied, true, "applied");
  t.eq([await rstatus(a.id), await rstatus(b.id)], ["SKIPPED", "CALLED"], "A SKIPPED, B CALLED");
  t.ok((await dbRow(a.id)).finished_at, "finished_at set");
  t.eq(await runOf(room), run0 + 1, "new run for B");
  const pb = await pbRow(room.id);
  t.ok(isUuid(pb.command_id), "a fresh command id was set");
  t.eq(pb.command_kind, "skip", "command kind skip");
  const types = await evTypesAfter(room.id, rev0);
  t.ok(types.includes("playback.command"), `playback.command emitted (got ${types})`);
  const run1 = await startPlaying(t, room, st);
  const s2 = await cmd(room, "skip", b.id);
  t.status(s2, 200, "skip while PLAYING");
  t.eq([await rstatus(b.id), await rstatus(c.id)], ["SKIPPED", "CALLED"], "B SKIPPED, C CALLED");
  t.status(await rep(room, st, { kind: "ended", runNo: run1, positionS: 5 }), 200, "late ended for the skipped run");
  t.eq([await rstatus(c.id), await runOf(room)], ["CALLED", run1 + 1], "late ended of the skipped run is stale: C untouched");
  const pbs = (await hostSnap(room)).playback;
  t.ok(typeof pbs.commandAt === "number" && Math.abs(pbs.commandAt - Date.now()) < 15_000, "commandAt is epoch ms");
  const last = await cmd(room, "skip", c.id);
  t.status(last, 200, "skip the last song");
  t.eq([await stateOf(room), await currentOf(room)], ["IDLE", null], "empty queue after skip: IDLE");
});

sc("K2", "double skip: same reservationId twice (sequential, parallel, replayed key) skips exactly one song", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  await setSettings(room.id, { maxPending: 10 });
  await liveStage(room);
  const ids = [];
  for (const l of ["L1", "L2", "L3", "L4", "L5"]) ids.push((await reserveOk(t, room, g.jar, l)).id);
  const k = key();
  const first = await cmd(room, "skip", ids[0], { idem: k });
  t.status(first, 200, "skip L1");
  const second = await cmd(room, "skip", ids[0]);
  t.status(second, 200, "second skip of the same song is a 200 no-op");
  t.eq(second.json?.data?.applied, false, "not applied");
  const replay = await cmd(room, "skip", ids[0], { idem: k });
  t.status(replay, [200, 201], "same-key replay");
  t.eq(await Promise.all(ids.map(rstatus)), ["SKIPPED", "CALLED", "PENDING", "PENDING", "PENDING"], "only L1 skipped; L2 is current");
  const rs = await Promise.all([cmd(room, "skip", ids[1]), cmd(room, "skip", ids[1]), cmd(room, "skip", ids[1])]);
  t.ok(rs.every((r) => r.status === 200), `parallel skips all 200 (got ${rs.map((r) => r.status)})`);
  t.eq(rs.filter((r) => r.json?.data?.applied === true).length, 1, "exactly one of three parallel skips applied");
  t.eq(await Promise.all(ids.map(rstatus)), ["SKIPPED", "SKIPPED", "CALLED", "PENDING", "PENDING"], "L2 skipped once; L3 is current, not skipped");
});

sc("K3", "skip/restart/pause/resume with a wrong, unknown or non-current reservationId: 200 no-op; bad body 4xx; nothing changes", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  await reserveOk(t, room, g.jar, "W1");
  const w2 = await reserveOk(t, room, g.jar, "W2");
  await startPlaying(t, room, st);
  const pbBefore = JSON.stringify(await pbRow(room.id));
  const rev0 = await revOf(room);
  for (const kind of ["skip", "restart", "pause", "resume"]) {
    for (const [why, rid] of [["a waiting song", w2.id], ["an unknown id", crypto.randomUUID()]] as const) {
      const r = await cmd(room, kind, rid);
      t.status(r, 200, `${kind} with ${why}`);
      t.eq(r.json?.data?.applied, false, `${kind} with ${why} not applied`);
    }
    for (const body of [{}, { reservationId: "nope" }, { reservationId: null }, { reservationId: 5 }]) t.status(await hostPost(room, `playback/${kind}`, body), "4xx", `${kind} body ${JSON.stringify(body)}`);
  }
  t.eq(JSON.stringify(await pbRow(room.id)), pbBefore, "playback row untouched");
  t.eq(await revOf(room), rev0, "no revision bump");
  const cur = await currentOf(room);
  const rs = await cmd(room, "resume", cur!);
  t.status(rs, 200, "resume while already PLAYING");
  t.eq([rs.json?.data?.applied, await stateOf(room), await currentOf(room)], [false, "PLAYING", cur], "resume while PLAYING is a no-op");
});

sc("K4", "restart: runNo+1, same song, LOADING at 0; old-run reports go stale; replay of the same key restarts once", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "T1");
  await reserveOk(t, room, g.jar, "T2");
  const run = await startPlaying(t, room, st);
  await stPost(room, st, "position", { runNo: run, positionS: 90 });
  const k = key();
  const r = await cmd(room, "restart", a.id, { idem: k });
  t.status(r, 200, "restart");
  t.eq(r.json?.data?.applied, true, "applied");
  const pb = await pbRow(room.id);
  t.eq([pb.state, pb.reservation_id, pb.run_no, pb.position_s, pb.command_kind], ["LOADING", a.id, run + 1, 0, "restart"], "LOADING, same song, runNo+1, position 0, kind restart");
  t.ok(isUuid(pb.command_id), "fresh command id");
  t.status(await cmd(room, "restart", a.id, { idem: k }), [200, 201], "same-key replay");
  t.eq(await runOf(room), run + 1, "replay did not restart again");
  const stale = await rep(room, st, { kind: "ended", runNo: run, positionS: 200 });
  t.eq(stale.json?.data?.applied, false, "the old run's ended is stale");
  t.eq(await rstatus(a.id), "PLAYING", "song not completed by the stale ended");
  t.status(await rep(room, st, { kind: "playing", runNo: run + 1, positionS: 0, durationS: 200 }), 200, "new run plays");
  t.eq(await stateOf(room), "PLAYING", "PLAYING again");
  t.status(await rep(room, st, { kind: "paused", runNo: run + 1, positionS: 10 }), 200, "pause");
  const r2 = await cmd(room, "restart", a.id);
  t.eq([r2.json?.data?.applied, await runOf(room), await stateOf(room)], [true, run + 2, "LOADING"], "restart from PAUSED works");
});

sc("K5", "pause/resume: PAUSED keeps the song PLAYING; resume returns; command ids; stage ack sets ackedCommandId + event; ack of nothing is ignored", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "U1");
  const run = await startPlaying(t, room, st);
  await stPost(room, st, "position", { runNo: run, positionS: 33 });
  const p = await cmd(room, "pause", a.id);
  t.status(p, 200, "pause");
  t.eq(p.json?.data?.applied, true, "applied");
  let pb = await pbRow(room.id);
  t.eq([pb.state, await rstatus(a.id), pb.command_kind, pb.run_no], ["PAUSED", "PLAYING", "pause", run], "PAUSED, song still PLAYING, kind pause, same run");
  const pauseCmd = pb.command_id as string;
  t.ok(isUuid(pauseCmd) && pb.acked_command_id !== pauseCmd, "command pending (not acked yet)");
  const snapPb = (await hostSnap(room)).playback;
  t.eq([snapPb.commandId, snapPb.ackedCommandId === snapPb.commandId], [pauseCmd, false], "snapshot exposes commandId and an unacked state");
  const again = await cmd(room, "pause", a.id);
  t.eq(again.json?.data?.applied, false, "pause while PAUSED is a no-op");
  t.eq((await pbRow(room.id)).command_id, pauseCmd, "no new command id from the no-op");
  const rev0 = await revOf(room);
  const bogus = await stPost(room, st, "ack", { commandId: crypto.randomUUID() });
  t.status(bogus, 200, "ack of an unknown command id is harmless");
  t.eq([(await pbRow(room.id)).acked_command_id, await revOf(room)], [null, rev0], "unknown command id acks nothing");
  t.status(await stPost(room, st, "ack", { commandId: "nope" }), "4xx", "malformed command id refused");
  t.status(await stPost(room, st, "ack", {}), "4xx", "missing command id refused");
  const ack = await stPost(room, st, "ack", { commandId: pauseCmd });
  t.status(ack, 200, "ack");
  t.eq((await pbRow(room.id)).acked_command_id, pauseCmd, "acked_command_id set");
  t.eq(await revOf(room), rev0 + 1, "ack emits one event");
  t.eq((await hostSnap(room)).playback.ackedCommandId, pauseCmd, "host snapshot shows the ack");
  t.status(await stPost(room, st, "ack", { commandId: pauseCmd }), 200, "second ack");
  t.eq(await revOf(room), rev0 + 1, "second ack is a no-op");
  const r = await cmd(room, "resume", a.id);
  t.eq(r.json?.data?.applied, true, "resume applied");
  pb = await pbRow(room.id);
  t.eq([pb.state, pb.command_kind, pb.command_id !== pauseCmd], ["PLAYING", "resume", true], "PLAYING again with a new command id");
  t.eq(pb.position_s, 33, "position kept across pause/resume (no seeking)");
  t.status(await ended(room, st, run, 100), 200, "the song then ends normally");
  t.eq(await rstatus(a.id), "COMPLETED", "COMPLETED");
});

sc("K6", "pause/resume/restart/skip need the right state: pause while CALLED/LOADING, resume while PLAYING are no-ops", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "Y1");
  const pbBefore = JSON.stringify(await pbRow(room.id));
  t.eq((await cmd(room, "pause", a.id)).json?.data?.applied, false, "pause while CALLED is not applied (card: Pause off)");
  t.eq(JSON.stringify(await pbRow(room.id)), pbBefore, "unchanged");
  const run = await runOf(room);
  await rep(room, st, { kind: "loading", runNo: run });
  t.eq((await cmd(room, "pause", a.id)).json?.data?.applied, false, "pause while LOADING is not applied");
  t.eq(await stateOf(room), "LOADING", "still LOADING");
});

sc("K7", "race: host skip vs stage ended on the same run -> exactly one song finished, exactly one next called", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const ids = [];
  for (const l of ["Z1", "Z2", "Z3"]) ids.push((await reserveOk(t, room, g.jar, l)).id);
  const run = await startPlaying(t, room, st);
  const rs = await Promise.all([cmd(room, "skip", ids[0]), ended(room, st, run), cmd(room, "skip", ids[0])]);
  t.ok(rs.every((r) => r.status === 200), `all 200 (got ${rs.map((r) => r.status)})`);
  const sts = await Promise.all(ids.map(rstatus));
  t.ok(["SKIPPED", "COMPLETED"].includes(sts[0]), `first song finished once (${sts[0]})`);
  t.eq(sts.slice(1), ["CALLED", "PENDING"], "second CALLED, third untouched");
  t.eq(await runOf(room), run + 1, "exactly one new run");
});

sc("K8", "host-less progression: with the host's credential never used, a whole song cycle (report, end, next) runs on stage reports alone", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "H1");
  const b = await reserveOk(t, room, g.jar, "H2");
  const run = await startPlaying(t, room, st);
  await ended(room, st, run);
  const run2 = await startPlaying(t, room, st);
  await ended(room, st, run2);
  t.eq([await rstatus(a.id), await rstatus(b.id), await stateOf(room)], ["COMPLETED", "COMPLETED", "IDLE"], "both songs ran and the room is idle again");
});

// =====================================================================
// F  failures (brief s7.5, plan Approach 6 table, Review fixes 11, 13)
// =====================================================================
sc("F1", "error 100 on a catalog song: NEEDS_REPLACEMENT keeping its round, next CALLED, failure counted once; host/performer/guest see different amounts", async (t) => {
  const room = await mkRoom();
  const [ann, bob, cy] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob"), await mkGuest(room, "Cy")];
  const st = await liveStage(room);
  const song = await mkSong("F1");
  const a = await reserveVersion(t, room, ann.jar, song.versionId);
  const b = await reserveOk(t, room, bob.jar, "F1b");
  const roundBefore = await roundOf(a);
  const run = await startPlaying(t, room, st);
  const rev0 = await revOf(room);
  const r = await rep(room, st, { kind: "error", runNo: run, code: 100 });
  t.status(r, 200, "error 100");
  t.eq(await rstatus(a), "NEEDS_REPLACEMENT", "song waits for a new video");
  t.eq((await dbRow(a)).round, roundBefore, "keeps its round (position)");
  t.eq((await dbRow(a)).failure?.code, 100, "failure code recorded");
  t.eq(await rstatus(b.id), "CALLED", "the queue moves on: next singer CALLED");
  t.eq(await runOf(room), run + 1, "new run for the next song");
  const ver = await versionRow(song.versionId);
  t.eq([ver.failure_count, ver.last_failure_rooms, ver.status], [1, [room.id], "PUBLISHED"], "catalog: failure_count 1, this room remembered, still PUBLISHED");
  t.ok((await evTypesAfter(room.id, rev0)).some((e) => /^playback\./.test(e)), "a playback.* event was emitted");
  const host = await snap(room, room.host);
  const hrow = host.json.data.queue.find((q: Json) => q.id === a);
  t.eq(hrow?.failure?.code, 100, "host row carries failure.code");
  t.ok(/removed|private/i.test(hrow?.failure?.reason ?? ""), `host reason is plain (${hrow?.failure?.reason})`);
  t.ok(Array.isArray(hrow?.altVersions), "host row carries altVersions");
  t.eq(hrow?.altVersions?.map((v: Json) => v.id), [song.altId], "only the other PUBLISHED version is offered (not the failed one, not the UNAVAILABLE one)");
  t.ok("stageState" in host.json.data, "host snapshot carries stageState");
  const perf = await snap(room, ann.jar);
  const prow = perf.json.data.queue.find((q: Json) => q.id === a);
  t.ok(/removed|private/i.test(prow?.failureReason ?? ""), `performer gets a plain failureReason (${prow?.failureReason})`);
  t.ok(!("failure" in prow), "performer row has no failure object (no code)");
  t.eq(prow?.altVersions?.map((v: Json) => v.id), [song.altId], "performer gets altVersions");
  t.ok(!("stageState" in perf.json.data), "performer snapshot has no stageState");
  t.ok(!/"code":100|player/i.test(JSON.stringify(prow)), "no player code in the performer's row");
  const other = await snap(room, cy.jar);
  const orow = other.json.data.queue.find((q: Json) => q.id === a);
  t.ok(!orow || (!("failure" in orow) && !("failureReason" in orow) && !("altVersions" in orow)), "another guest's row has none of failure / failureReason / altVersions");
  t.ok(!("stageState" in other.json.data), "another guest has no stageState");
  t.ok(!/config_error|needs_tap|player_error|"code"|"failure"/.test(JSON.stringify(other.json.data.playback ?? {})), "guest playback block has no failure code or stage state");
  const sshot = await stageSnap(room, st);
  t.ok(!sshot.text.includes('"failure"') && !sshot.text.includes("NEEDS_REPLACEMENT") && !sshot.text.includes("stageState"), "stage snapshot carries no failure detail");
});

sc("F2", "permanent codes 101, 150, 2: NEEDS_REPLACEMENT with plain reasons; 101/150 counted for the catalog, 2 is not", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const cases: [number, RegExp, number][] = [[101, /embed/i, 1], [150, /embed/i, 1], [2, /valid/i, 0]];
  for (const [code, reason, counted] of cases) {
    const song = await mkSong(`F2c${code}`);
    const id = await reserveVersion(t, room, ann.jar, song.versionId);
    t.eq(await rstatus(id), "CALLED", `code ${code}: song called`);
    const run = await startPlaying(t, room, st);
    t.status(await rep(room, st, { kind: "error", runNo: run, code }), 200, `error ${code}`);
    t.eq(await rstatus(id), "NEEDS_REPLACEMENT", `${code}: NEEDS_REPLACEMENT immediately`);
    t.eq((await versionRow(song.versionId)).failure_count, counted, `${code}: catalog failure_count ${counted}`);
    const row = (await queueOf(room, ann.jar)).find((q) => q.id === id);
    t.ok(reason.test(row?.failureReason ?? ""), `${code}: performer reason matches ${reason} (${row?.failureReason})`);
    const hrow = (await queueOf(room, room.host)).find((q) => q.id === id);
    t.eq(hrow?.failure?.code, code, `${code}: host sees the code`);
    t.eq(await stateOf(room), "IDLE", `${code}: empty queue after failure -> IDLE`);
  }
  const plain = await reserveOk(t, room, bob.jar, "F2p");
  const run = await startPlaying(t, room, st);
  t.status(await rep(room, st, { kind: "error", runNo: run, code: 150 }), 200, "error 150 on a pasted video (no catalog version)");
  t.eq(await rstatus(plain.id), "NEEDS_REPLACEMENT", "pasted video also waits for replacement");
});

sc("F3", "catalog: same room twice counts once; a second distinct room makes the version UNAVAILABLE; it is then refused for new reservations", async (t) => {
  const roomA = await mkRoom();
  const roomB = await mkRoom();
  const roomC = await mkRoom();
  const [ga, gb, gc] = [await mkGuest(roomA, "Ana"), await mkGuest(roomB, "Bea"), await mkGuest(roomC, "Cai")];
  const [sa, sb] = [await liveStage(roomA), await liveStage(roomB)];
  const song = await mkSong("F3");
  const failOnce = async (room: Room, g: Guest, st: Jar) => {
    const id = await reserveVersion(t, room, g.jar, song.versionId);
    const run = await startPlaying(t, room, st);
    t.status(await rep(room, st, { kind: "error", runNo: run, code: 100 }), 200, "error 100");
    return id;
  };
  const a1 = await failOnce(roomA, ga, sa);
  t.eq((await versionRow(song.versionId)).failure_count, 1, "room A: count 1");
  t.status(await rsvPost(roomA, roomA.host, a1, "retry"), 200, "host retries it");
  const run = await startPlaying(t, roomA, sa);
  t.status(await rep(roomA, sa, { kind: "error", runNo: run, code: 100 }), 200, "fails again in the same room");
  const v1 = await versionRow(song.versionId);
  t.eq([v1.failure_count, v1.status, v1.last_failure_rooms], [1, "PUBLISHED", [roomA.id]], "same room twice: still one failure, still PUBLISHED (once per distinct room)");
  await failOnce(roomB, gb, sb);
  const v2 = await versionRow(song.versionId);
  t.eq([v2.failure_count, v2.status], [2, "UNAVAILABLE"], "second distinct room: UNAVAILABLE");
  t.status(await reserve(roomC, gc.jar, { versionId: song.versionId }), "4xx", "an UNAVAILABLE version can no longer be reserved from the songbook");
});

sc("F4", "code 5 and timeout: one reload (retries+1, runNo+1, LOADING), then NEEDS_REPLACEMENT, never counted for the catalog; each song gets its own single retry", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const song = await mkSong("F4");
  const a = await reserveVersion(t, room, ann.jar, song.versionId);
  const b = await reserveOk(t, room, bob.jar, "F4b");
  const run = await startPlaying(t, room, st);
  t.status(await rep(room, st, { kind: "error", runNo: run, code: 5 }), 200, "first error 5");
  let pb = await pbRow(room.id);
  t.eq([pb.state, pb.run_no, pb.retries, pb.reservation_id], ["LOADING", run + 1, 1, a], "reload once: LOADING, runNo+1, retries 1, same song");
  t.ok(["CALLED", "PLAYING"].includes(await rstatus(a)), "song is not failed after one error 5");
  t.eq((await rep(room, st, { kind: "error", runNo: run, code: 5 })).json?.data?.applied, false, "an error from the old run is stale");
  t.eq(await runOf(room), run + 1, "stale error did not retry again");
  t.status(await rep(room, st, { kind: "error", runNo: run + 1, code: 5 }), 200, "second error 5");
  t.eq(await rstatus(a), "NEEDS_REPLACEMENT", "second failure: NEEDS_REPLACEMENT");
  t.eq((await dbRow(a)).failure?.code, 5, "failure code 5 recorded");
  t.eq((await versionRow(song.versionId)).failure_count, 0, "code 5 is never counted against the catalog");
  const prow = (await queueOf(room, ann.jar)).find((q) => q.id === a);
  t.ok(/wouldn.t load/i.test(prow?.failureReason ?? ""), `performer reason "wouldn't load" (${prow?.failureReason})`);
  t.eq(await rstatus(b.id), "CALLED", "next singer called");
  const runB = await runOf(room);
  await rep(room, st, { kind: "loading", runNo: runB });
  t.status(await rep(room, st, { kind: "error", runNo: runB, code: "timeout" }), 200, "timeout on the next song");
  pb = await pbRow(room.id);
  t.eq([pb.state, pb.run_no, pb.retries, pb.reservation_id], ["LOADING", runB + 1, 1, b.id], "the next song gets its own one retry (timeout)");
  t.ok(["CALLED", "PLAYING"].includes(await rstatus(b.id)), "not failed after one timeout");
  t.status(await rep(room, st, { kind: "error", runNo: runB + 1, code: "timeout" }), 200, "second timeout");
  t.eq(await rstatus(b.id), "NEEDS_REPLACEMENT", "second timeout fails it");
  t.eq(await stateOf(room), "IDLE", "queue empty -> IDLE");
});

sc("F5", "error 153: host-only config notice (stageState config_error), song NEEDS_REPLACEMENT, never counted; guests learn nothing about it", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const song = await mkSong("F5");
  const a = await reserveVersion(t, room, ann.jar, song.versionId);
  const b = await reserveOk(t, room, bob.jar, "F5b");
  const run = await startPlaying(t, room, st);
  t.status(await rep(room, st, { kind: "error", runNo: run, code: 153 }), 200, "error 153");
  t.eq(await rstatus(a), "NEEDS_REPLACEMENT", "treated as permanent for this song");
  t.eq((await versionRow(song.versionId)).failure_count, 0, "153 is the stage's problem: not counted");
  t.eq(await rstatus(b.id), "CALLED", "queue moves on");
  const host = await hostSnap(room);
  t.eq(host.stageState, "config_error", "host stageState config_error");
  const hrow = host.queue.find((q: Json) => q.id === a);
  t.ok(/stage configuration/i.test(hrow?.failure?.reason ?? ""), `host reason "Stage configuration problem" (${hrow?.failure?.reason})`);
  const perf = await snap(room, ann.jar);
  const prow = perf.json.data.queue.find((q: Json) => q.id === a);
  t.ok(typeof prow?.failureReason === "string" && !/153|configuration|stage/i.test(prow.failureReason), `performer gets a plain reason without the config problem (${prow?.failureReason})`);
  t.ok(!/config_error|stageState/.test(perf.text), "performer snapshot has no config_error / stageState");
  const guest = await snap(room, bob.jar);
  t.ok(!/config_error|stageState|onfiguration/.test(guest.text), "other guest sees nothing of it");
});

sc("F6", "notices needs_tap / config_error / player_error / player_ok: host-only stageState, song and state untouched, not a failure", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const song = await mkSong("F6");
  const a = await reserveVersion(t, room, g.jar, song.versionId);
  const run = await runOf(room);
  t.status(await rep(room, st, { kind: "loading", runNo: run }), 200, "loading");
  for (const [kind, expected] of [["needs_tap", "needs_tap"], ["player_error", "player_error"], ["config_error", "config_error"], ["player_ok", "ok"]] as const) {
    const rev0 = await revOf(room);
    t.status(await rep(room, st, { kind, runNo: run }), 200, kind);
    t.eq((await hostSnap(room)).stageState, expected, `host stageState after ${kind}`);
    t.eq([await rstatus(a), await stateOf(room), await runOf(room)], ["CALLED", "LOADING", run], `${kind}: song, state and run untouched`);
    t.eq(await revOf(room), rev0 + 1, `${kind}: the host is told (one event)`);
    const gs = await snap(room, g.jar);
    t.ok(!("stageState" in gs.json.data) && (expected === "ok" || !gs.text.includes(expected)), `${kind}: the guest is not told`);
  }
  const rev1 = await revOf(room);
  await rep(room, st, { kind: "player_ok", runNo: run });
  t.eq(await revOf(room), rev1, "repeating the same notice emits nothing");
  t.eq((await versionRow(song.versionId)).status, "PUBLISHED", "a stage-side problem never makes a catalog version UNAVAILABLE");
  t.status(await rep(room, st, { kind: "needs_tap", runNo: run }), 200, "tap needed again");
  t.status(await rep(room, st, { kind: "playing", runNo: run, positionS: 0, durationS: 100 }), 200, "playing after the tap");
  t.eq((await hostSnap(room)).stageState, "ok", "a real PLAYING clears the notice");
});

sc("F7", "failure with a live stage and empty queue -> IDLE; then a replaced song is CALLED at once", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "F7");
  const run = await startPlaying(t, room, st);
  t.status(await rep(room, st, { kind: "error", runNo: run, code: 100 }), 200, "error 100");
  t.eq([await rstatus(a.id), await stateOf(room), await currentOf(room)], ["NEEDS_REPLACEMENT", "IDLE", null], "IDLE with nothing current");
  const rep1 = await rsvPost(room, g.jar, a.id, "replace", { videoId: vid("F7new") });
  t.status(rep1, 200, "performer replaces it");
  t.eq(await rstatus(a.id), "CALLED", "replaced song re-enters and is called straight away (idle, stage live)");
  t.eq((await dbRow(a.id)).failure, null, "failure cleared");
});

sc("F8", "retry (host): NEEDS_REPLACEMENT -> PENDING, failure cleared, keeps round; idle live stage calls it; refuses non-failed, guests", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const a = await seedRow(room, ann.pid, "RA", "NEEDS_REPLACEMENT", 0);
  await seedRow(room, bob.pid, "RB", "PENDING", 0);
  const c = await seedRow(room, ann.pid, "RC", "PENDING", 1);
  t.eq(await pendingOrder(room, ann.jar), "RBRC", "fixture: RA waits for a video, not in the order");
  const rev0 = await revOf(room);
  t.status(await rsvPost(room, ann.jar, a.id, "retry"), 403, "performer cannot retry (host only)");
  t.status(await rsvPost(room, room.host, c.id, "retry"), 409, "retry on a PENDING song refused (409)");
  t.status(await rsvPost(room, room.host, crypto.randomUUID(), "retry"), 404, "unknown id 404");
  t.eq(await revOf(room), rev0, "refusals change nothing");
  const k = key();
  t.status(await rsvPost(room, room.host, a.id, "retry", {}, { idem: k }), 200, "host retries RA");
  const row = await dbRow(a.id);
  t.eq([row.status, row.failure, row.round], ["PENDING", null, 0], "PENDING, failure cleared, round kept");
  t.eq(await pendingOrder(room, ann.jar), "RARBRC", "re-enters by its stored round and age, not force-placed (plan fix 10)");
  t.ok((await evTypesAfter(room.id, rev0)).length >= 1, "an event was emitted");
  const rev1 = await revOf(room);
  t.status(await rsvPost(room, room.host, a.id, "retry", {}, { idem: k }), [200, 201], "same-key replay");
  t.eq(await revOf(room), rev1, "replay emits nothing");
  t.eq(await stateOf(room), "IDLE", "no stage: retry calls nobody");
  const live = await mkRoom();
  const cy = await mkGuest(live, "Cy");
  const d = await seedRow(live, cy.pid, "RD", "NEEDS_REPLACEMENT", 0);
  await liveStage(live);
  t.eq(await stateOf(live), "IDLE", "live stage, only a failed song: IDLE");
  t.status(await rsvPost(live, live.host, d.id, "retry"), 200, "host retries it");
  t.eq(await rstatus(d.id), "CALLED", "idle + live stage: the retried song is called straight away");
});

sc("F9", "drop (host): NEEDS_REPLACEMENT -> FAILED, later PENDING + NEEDS_REPLACEMENT rounds of that performer drop by one; others untouched; refuses non-failed", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const a = await seedRow(room, ann.pid, "DA", "NEEDS_REPLACEMENT", 0);
  const b = await seedRow(room, ann.pid, "DB", "PENDING", 1);
  const c = await seedRow(room, ann.pid, "DC", "NEEDS_REPLACEMENT", 2);
  const d = await seedRow(room, ann.pid, "DD", "PENDING", 3);
  const x = await seedRow(room, bob.pid, "DX", "PENDING", 2);
  t.status(await rsvPost(room, ann.jar, a.id, "drop"), 403, "performer cannot drop");
  t.status(await rsvPost(room, room.host, b.id, "drop"), 409, "drop on PENDING refused (409)");
  t.eq(await Promise.all([a, b, c, d, x].map((r) => roundOf(r.id))), [0, 1, 2, 3, 2], "refusals change nothing");
  const rev0 = await revOf(room);
  const k = key();
  t.status(await rsvPost(room, room.host, a.id, "drop", {}, { idem: k }), 200, "host drops DA");
  const row = await dbRow(a.id);
  t.eq(row.status, "FAILED", "FAILED");
  t.ok(row.finished_at, "finished_at set");
  t.eq(await Promise.all([b, c, d, x].map((r) => roundOf(r.id))), [0, 1, 2, 2], "Ann's later rounds close the gap (like cancel); Bob's untouched");
  t.eq(await revOf(room), rev0 + 1, "one revision");
  t.status(await rsvPost(room, room.host, a.id, "drop", {}, { idem: k }), [200, 201], "same-key replay");
  t.status(await rsvPost(room, room.host, a.id, "drop"), 409, "dropping again refused (no longer NEEDS_REPLACEMENT)");
  t.eq(await Promise.all([b, c, d].map((r) => roundOf(r.id))), [0, 1, 2], "replay and refusal did not decrement again");
  t.status(await rsvPost(room, room.host, c.id, "drop"), 200, "drop DC too");
  t.eq(await Promise.all([b, d].map((r) => roundOf(r.id))), [0, 1], "rounds close again");
  const e = await seedRow(room, ann.pid, "DE", "NEEDS_REPLACEMENT", 2);
  const f = await seedRow(room, ann.pid, "DF", "PENDING", 3);
  const rs = await Promise.all([rsvPost(room, room.host, e.id, "drop"), rsvPost(room, room.host, e.id, "drop"), rsvPost(room, room.host, e.id, "drop")]);
  t.eq(rs.filter((r) => r.status === 200).length, 1, `parallel drops: exactly one wins (got ${rs.map((r) => r.status)})`);
  t.ok(rs.filter((r) => r.status !== 200).every((r) => r.status === 409), "the others are 409");
  t.eq(await roundOf(f.id), 2, "the later round closed once, not three times");
});

sc("F10", "FU3: cancelling a PENDING song also pulls the performer's later NEEDS_REPLACEMENT rows one round forward", async (t) => {
  const room = await mkRoom();
  const ann = await mkGuest(room, "Ann");
  const a = await seedRow(room, ann.pid, "UA", "PENDING", 0);
  const b = await seedRow(room, ann.pid, "UB", "NEEDS_REPLACEMENT", 1);
  const c = await seedRow(room, ann.pid, "UC", "PENDING", 2);
  t.status(await rsvPost(room, ann.jar, a.id, "cancel"), 200, "Ann cancels UA");
  t.eq(await Promise.all([b, c].map((r) => roundOf(r.id))), [0, 1], "the waiting-for-video song shares no round with the next pending one (plan FU3)");
  t.eq(await pendingOrder(room, ann.jar), "UC", "queue still consistent");
});

sc("F11", "replace of a failed song: performer or host; by new link or by an alternative version; re-enters by stored round; duplicates ids kept; non-performer refused", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const song = await mkSong("F11");
  const cur = await reserveOk(t, room, bob.jar, "F11cur");
  const a = await reserveVersion(t, room, ann.jar, song.versionId);
  const later = await reserveOk(t, room, bob.jar, "F11x");
  const run = await startPlaying(t, room, st);
  t.status(await cmd(room, "skip", cur.id), 200, "skip so Ann's song is called");
  const run2 = await runOf(room);
  await rep(room, st, { kind: "loading", runNo: run2 });
  t.status(await rep(room, st, { kind: "error", runNo: run2, code: 150 }), 200, "Ann's video fails with 150");
  t.eq(await rstatus(a), "NEEDS_REPLACEMENT", "waiting for a new video");
  t.eq(await rstatus(later.id), "CALLED", "Bob's next song is on");
  const roundA = await roundOf(a);
  t.status(await rsvPost(room, bob.jar, a, "replace", { videoId: vid("F11bad") }), 403, "another guest cannot replace it");
  t.status(await rsvPost(room, ann.jar, a, "replace", { versionId: song.deadAltId }), "4xx", "an UNAVAILABLE version is refused");
  t.eq(await rstatus(a), "NEEDS_REPLACEMENT", "refusals leave it as is");
  const r = await rsvPost(room, ann.jar, a, "replace", { versionId: song.altId });
  t.status(r, 200, "performer replaces it with the alternative version");
  const row = await dbRow(a);
  t.eq([row.status, row.version_id, row.video_id, row.failure, row.round], ["PENDING", song.altId, song.altVideoId, null, roundA], "PENDING again on the new version, failure cleared, round kept");
  t.eq(await pinnedLabels(room), labelOf(song.altVideoId), "it is the only waiting song so it is the announced next, by order not by force");
  void run;
});

sc("F12", "re-entry by stored round: a replaced song sorts by its stored round (not force-placed after the pinned next); the host may replace too", async (t) => {
  const room = await mkRoom();
  const [ann, bob, cy, dan] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob"), await mkGuest(room, "Cy"), await mkGuest(room, "Dan")];
  const a = await seedRow(room, ann.pid, "VA", "NEEDS_REPLACEMENT", 1);
  await seedRow(room, bob.pid, "VB", "PENDING", 0);
  await seedRow(room, cy.pid, "VC", "PENDING", 0);
  await seedRow(room, dan.pid, "VD", "PENDING", 0);
  await liveStage(room);
  t.eq(await pinnedLabels(room), "VC", "fixture: VB called, VC is the announced next");
  t.eq(await pendingOrder(room, ann.jar), "VCVD", "fixture: VC then VD wait");
  t.status(await rsvPost(room, room.host, a.id, "replace", { videoId: vid("VAnew") }), 200, "host replaces Ann's failed song");
  const row = await dbRow(a.id);
  t.eq([row.status, row.failure, row.round], ["PENDING", null, 1], "PENDING, failure cleared, stored round 1");
  t.eq(await pendingOrder(room, ann.jar), "VCVDVAnew", "pinned VC first, then by stored round: VD (round 0) before the replaced song (round 1)");
  t.eq(await pinnedLabels(room), "VC", "the pin did not move");
});

// =====================================================================
// B  break (S3-D2)
// =====================================================================
sc("B1", "break while PLAYING: pending flag, song finishes, then BREAK (nobody called); reservations continue; resume-break calls next", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const a = await reserveOk(t, room, ann.jar, "B1a");
  const b = await reserveOk(t, room, bob.jar, "B1b");
  const run = await startPlaying(t, room, st);
  const r = await hostPost(room, "playback/break");
  t.status(r, 200, "Take a break");
  const mid = (await hostSnap(room)).playback;
  t.eq([mid.state, mid.breakPending, await rstatus(a.id)], ["PLAYING", true, "PLAYING"], "song keeps playing, break is pending");
  t.eq((await hostPost(room, "playback/break")).status, 200, "second Take a break is harmless");
  t.status(await ended(room, st, run), 200, "song ends");
  t.eq(await stateOf(room), "BREAK", "BREAK instead of calling next");
  t.eq(await rstatus(b.id), "PENDING", "next singer not called");
  t.eq(await currentOf(room), null, "no current song on break");
  t.eq((await hostSnap(room)).playback.breakPending, false, "pending flag cleared once on break");
  const c = await reserveOk(t, room, ann.jar, "B1c");
  t.eq([await rstatus(b.id), await rstatus(c.id), await stateOf(room)], ["PENDING", "PENDING", "BREAK"], "reservations continue during the break, nothing is called");
  t.eq((await stageSnap(room, st)).json?.data?.playback?.state, "BREAK", "stage snapshot says BREAK");
  t.status(await stPost(room, st, "start"), 200, "stage reload (Start) during a break");
  t.eq(await stateOf(room), "BREAK", "Start does not end the break");
  const rb = await hostPost(room, "playback/resume-break");
  t.status(rb, 200, "Resume");
  t.eq([await stateOf(room), await rstatus(b.id)], ["CALLED", "CALLED"], "resume-break calls the next singer");
  const rbAgain = await hostPost(room, "playback/resume-break");
  t.status(rbAgain, 200, "resume-break when not on break is a no-op");
  t.eq(await rstatus(b.id), "CALLED", "still B only");
});

sc("B2", "break while IDLE is immediate; reservations wait; resume-break calls the head; break during CALLED never cancels the announced singer", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  t.status(await hostPost(room, "playback/break"), 200, "break in IDLE");
  t.eq(await stateOf(room), "BREAK", "straight to BREAK");
  const a = await reserveOk(t, room, ann.jar, "B2a");
  t.eq([await rstatus(a.id), await stateOf(room)], ["PENDING", "BREAK"], "a reservation on break is not called");
  t.status(await hostPost(room, "playback/resume-break"), 200, "resume");
  t.eq(await rstatus(a.id), "CALLED", "head called on resume");
  const b = await reserveOk(t, room, bob.jar, "B2b");
  t.status(await hostPost(room, "playback/break"), 200, "break while CALLED");
  t.eq(await rstatus(a.id), "CALLED", "the announced singer is not cancelled");
  t.eq(await stateOf(room), "CALLED", "state unchanged until the song is done");
  const run = await startPlaying(t, room, st);
  t.status(await ended(room, st, run), 200, "ended");
  t.eq([await stateOf(room), await rstatus(b.id)], ["BREAK", "PENDING"], "then BREAK");
});

sc("B3", "pending break can be cancelled (resume-break), skip with a pending break goes to BREAK", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  const a = await reserveOk(t, room, g.jar, "B3a");
  const b = await reserveOk(t, room, g.jar, "B3b");
  const c = await reserveOk(t, room, g.jar, "B3c");
  const run = await startPlaying(t, room, st);
  t.status(await hostPost(room, "playback/break"), 200, "break");
  t.status(await hostPost(room, "playback/resume-break"), 200, "cancel the pending break");
  t.eq((await hostSnap(room)).playback.breakPending, false, "pending cleared");
  t.status(await ended(room, st, run), 200, "ended");
  t.eq([await rstatus(a.id), await rstatus(b.id), await stateOf(room)], ["COMPLETED", "CALLED", "CALLED"], "cancelled break: next is called as usual");
  await hostPost(room, "playback/break");
  t.status(await cmd(room, "skip", b.id), 200, "skip with a break pending");
  t.eq([await rstatus(b.id), await stateOf(room), await rstatus(c.id)], ["SKIPPED", "BREAK", "PENDING"], "skip is an end-of-song: BREAK, next not called");
});

sc("B4", "break pending + failure of the current song: the next singer is not called, the room goes to BREAK; break permissions already covered by A1", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const a = await reserveOk(t, room, ann.jar, "B4a");
  const b = await reserveOk(t, room, bob.jar, "B4b");
  const run = await startPlaying(t, room, st);
  t.status(await hostPost(room, "playback/break"), 200, "break");
  t.status(await rep(room, st, { kind: "error", runNo: run, code: 100 }), 200, "error 100");
  t.eq([await rstatus(a.id), await rstatus(b.id), await stateOf(room)], ["NEEDS_REPLACEMENT", "PENDING", "BREAK"], "failed song waits for a video; Bob is not called; BREAK");
});

sc("C13", "mode switch and play-next keep the announced pin first; current song undisturbed", async (t) => {
  const room = await mkRoom();
  const [mig, kov] = [await mkGuest(room, "Miguel"), await mkGuest(room, "Kovie")];
  await liveStage(room);
  const m1 = await reserveOk(t, room, mig.jar, "W1");
  await reserveOk(t, room, mig.jar, "W2");
  const k1 = await reserveOk(t, room, kov.jar, "W3");
  t.eq(await pinnedLabels(room), "W2", "W2 announced");
  t.status(await rsvPost(room, room.host, k1.id, "play-next"), 200, "host plays W3 next");
  t.eq([await pinnedLabels(room), await pendingOrder(room, mig.jar)], ["W3", "W3W2"], "W3 pinned and first");
  t.status(await hostPost(room, "queue/mode", { mode: "fifo" }), 200, "switch to fifo");
  t.eq([await pinnedLabels(room), await pendingOrder(room, mig.jar)], ["W3", "W3W2"], "pin survives the mode switch (brief s9.1)");
  t.status(await hostPost(room, "queue/mode", { mode: "fair" }), 200, "switch back");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND pinned_next`), 1, "exactly one pin");
  t.eq([await currentOf(room), await rstatus(m1.id)], [m1.id, "CALLED"], "the CALLED song is untouched by reordering");
  t.status(await rsvPost(room, mig.jar, m1.id, "cancel"), "4xx", "a guest cannot cancel the CALLED song");
  t.status(await rsvPost(room, room.host, m1.id, "cancel"), "4xx", "nor can the host (Skip is the way)");
  t.eq(await rstatus(m1.id), "CALLED", "still CALLED");
});

// =====================================================================
// D  disconnect: lease sweeper, reconnect
// =====================================================================
sc("D1", "lease lapse: sweeper emits stage.disconnected ONCE (15 s race), song state kept, link disconnected for host and guests; no calls while lapsed; Start resumes the same run", async (t) => {
  const room = await mkRoom();
  const [ann, bob] = [await mkGuest(room, "Ann"), await mkGuest(room, "Bob")];
  const st = await liveStage(room);
  const a = await reserveOk(t, room, ann.jar, "D1a");
  const run = await startPlaying(t, room, st);
  await stPost(room, st, "position", { runNo: run, positionS: 61 });
  const sse = await openSse("D1", `/api/rooms/${room.id}/events`, room.host);
  const ev = await raced(sse.waitFor("stage.disconnected", isType("stage.disconnected")), () => sql`UPDATE playback SET lease_expires_at = now() - interval '1 second' WHERE room_id = ${room.id}`);
  t.ok(ev, "host stream hears stage.disconnected");
  sse.close();
  const pb = await pbRow(room.id);
  t.eq([pb.lease_expires_at, pb.state, pb.run_no, pb.reservation_id], [null, "PLAYING", run, a.id], "lease cleared; playback state, run and song kept");
  t.ok(pb.stage_participant_id, "stage participant kept (so the link is disconnected, not none)");
  for (const [who, jar] of [["host", room.host], ["guest", ann.jar]] as const) t.eq((await snap(room, jar)).json.data.playback?.stage, "disconnected", `${who} sees the stage disconnected`);
  const hb = await stPost(room, st, "heartbeat");
  t.eq(hb.json?.data?.connected, false, "heartbeat after the sweep says connected:false (call Start again)");
  await sleep(11_000);
  t.eq(await count(sql`SELECT count(*)::int AS n FROM room_events WHERE room_id = ${room.id} AND event_type = 'stage.disconnected'`), 1, "stage.disconnected emitted once across sweeps");
  const rev = await revOf(room);
  t.eq(await rstatus(a.id), "PLAYING", "song still PLAYING after the sweeps");
  const b = await reserveOk(t, room, bob.jar, "D1b");
  t.eq(await rstatus(b.id), "PENDING", "while disconnected a new reservation is not called");
  t.eq(await runOf(room), run, "run unchanged");
  const s = await stPost(room, st, "start");
  t.status(s, 200, "stage reconnects with Start");
  t.eq([await rstatus(a.id), await runOf(room), await stateOf(room)], ["PLAYING", run, "PLAYING"], "same song, same run: it resumes, nothing re-called");
  t.eq((await snap(room, room.host)).json.data.playback.stage, "connected", "connected again");
  t.ok((await revOf(room)) > rev, "reconnect is announced");
});

sc("D2", "stage lapsed while IDLE: reservation waits; Start then calls the head", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  const st = await liveStage(room);
  await sql`UPDATE playback SET lease_expires_at = NULL WHERE room_id = ${room.id}`;
  const a = await reserveOk(t, room, g.jar, "D2");
  t.eq([await rstatus(a.id), await stateOf(room)], ["PENDING", "IDLE"], "no live lease: nothing CALLED");
  t.status(await stPost(room, st, "start"), 200, "start");
  t.eq(await rstatus(a.id), "CALLED", "Start calls it");
});

// =====================================================================
// V  snapshots: serverNow, playback, host-only fields, pending guests
// =====================================================================
sc("V1", "room snapshot: serverNow (epoch ms), playback for approved callers, stageState host-only, pending guest sees no playback", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const ok = await mkGuest(room, "Okay");
  await post(`/api/rooms/${room.id}/participants/${ok.pid}/approve`, { jar: room.host });
  const pend = await mkGuest(room, "Pen");
  await liveStage(room);
  const a = await reserveOk(t, room, ok.jar, "V1");
  const h = await snap(room, room.host);
  const g = await snap(room, ok.jar);
  const p = await snap(room, pend.jar);
  for (const [who, r] of [["host", h], ["guest", g], ["pending", p]] as const) {
    t.status(r, 200, `${who} snapshot`);
    t.ok(typeof r.json?.data?.serverNow === "number" && Math.abs(r.json.data.serverNow - Date.now()) < 15_000, `${who}: serverNow is epoch ms`);
  }
  for (const [who, r] of [["host", h], ["guest", g]] as const) {
    const pb = r.json.data.playback;
    t.eq([pb?.state, pb?.reservationId, pb?.stage, typeof pb?.runNo], ["CALLED", a.id, "connected", "number"], `${who}: playback block`);
    for (const k of ["positionS", "positionAt", "durationS", "commandId", "commandAt", "ackedCommandId", "breakPending"]) t.ok(k in pb, `${who}: playback.${k}`);
  }
  t.ok("stageState" in h.json.data, "host has stageState");
  t.ok(!("stageState" in g.json.data), "guest has no stageState");
  t.eq(p.json.data.playback, null, "pending guest gets no playback");
  t.eq([p.json.data.queue, p.json.data.mine], [[], []], "and no queue");
  t.ok(!("stageState" in p.json.data), "pending guest has no stageState");
  t.ok(!p.text.includes(a.id) && !p.text.includes(a.videoId), "pending guest learns nothing about the song playing");
});

sc("V2", "room snapshot shape before any playback: IDLE / stage none, serverNow, no failure fields", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  for (const [who, jar] of [["host", room.host], ["guest", g.jar]] as const) {
    const s = (await snap(room, jar)).json.data;
    t.eq([s.playback?.state, s.playback?.stage, s.playback?.reservationId], ["IDLE", "none", null], `${who}: IDLE, no stage, nothing current`);
  }
});

// =====================================================================
// X  envelope over everything seen in this run
// =====================================================================
sc("X1", "every error response is {error:{code,message[,details]}}; no 5xx; no internals leaked", async (t) => {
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
  const leak = errorLog.filter((e) => /postgres|drizzle|stack|node_modules|\bat \w+ \(|select .* from|ECONN|relation "/i.test(e.text));
  t.eq(leak.map((e) => `${e.where} ${e.text.slice(0, 80)}`), [], "no internals in error messages");
});

// A cold dev server compiles each route on first use, which can eat a scenario's whole deadline: touch every route once first (all answer 4xx).
async function warmUp() {
  const rid = crypto.randomUUID();
  const base = `/api/rooms/${rid}`;
  const posts = ["stage/pairing", "stage/start", "stage/report", "stage/position", "stage/heartbeat", "stage/ack", "playback/skip", "playback/restart", "playback/pause", "playback/resume", "playback/break", "playback/resume-break", `reservations/${rid}/retry`, `reservations/${rid}/drop`, `reservations/${rid}/replace`, `reservations/${rid}/cancel`, `reservations/${rid}/play-next`, "reservations", "join", "participants/" + rid + "/remove", "participants/" + rid + "/approve"];
  const calls = [...posts.map((p) => post(`${base}/${p}`, { body: {} })), post("/api/stage/pair", { body: { code: "000000" } }), post("/api/rooms", { body: { hostName: "warm" } }), get(base), get(`${base}/stage/snapshot`), get(`${base}/songbook`)];
  await Promise.allSettled(calls);
  const before = errorLog.length;
  errorLog.length = 0;
  serverErrors.length = 0;
  void before;
}
// ---------- runner ----------
async function main() {
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : undefined;
  try {
    await sql`SELECT 1 FROM rooms LIMIT 1`;
  } catch (e) {
    console.error(`Setup: ${DB_URL} has no migrated schema; start the dev server against it first (docs/contracts/slice-3-stage.md). ${(e as Error).message}`);
    process.exit(2);
  }
  try {
    const h = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(10_000) });
    if (h.status !== 200) throw new Error(`health ${h.status}`);
  } catch (e) {
    console.error(`Setup: app not reachable at ${BASE} (${(e as Error).message}).`);
    process.exit(2);
  }
  await warmUp();
  await sql`TRUNCATE rooms CASCADE`;
  try {
    if (!(await fetch(`${OEMBED}/health`, { signal: AbortSignal.timeout(5000) })).ok) throw new Error("bad health");
  } catch (e) {
    console.error(`Setup: oEmbed stub not reachable at ${OEMBED} (OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs). ${(e as Error).message}`);
    process.exit(2);
  }
  await sql`TRUNCATE songs, karaoke_versions, catalog_contributions, video_metadata_cache CASCADE`;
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
      const guard = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`[${s.id}] scenario exceeded ${SCENARIO_DEADLINE_MS / 1000}s; requests still in flight: ${[...inflight].join(" | ") || "none (stuck in a database query or a wait)"}`)), SCENARIO_DEADLINE_MS)));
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
      console.log(`       repro: timeout 120 node scripts/contract/stage.ts --only ${s.id}`);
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
