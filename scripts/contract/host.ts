// Golden contract for slice 4 (host control center: reject, settings, lock/unlock, close, stage disconnect, queue clear).
// Spec: docs/plans/mvp.md "Slice 4" (Ask ledger 4.1-4.11 + 4.17, Review fixes R1 R3 R4 R5 R6 R8 R9, Decisions + Build-time answers, Assumptions) + docs/brief.md s5.1, s6, s14, s18. Table of expectations: docs/contracts/slice-4-host.md.
// Run: timeout 300 node scripts/contract/host.ts   (one scenario: --only RJ1, or a family: --only RJ*)
// Needs: the app dev server on :3130 against birit_contract with OEMBED_URL=http://localhost:3141/oembed, `OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs`,
// and (optional, for LG1) CONTRACT_SERVER_LOG=<file the dev server's stdout goes to>.
// Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout.
import postgres from "postgres";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const SECRETS = new Set<string>();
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
      SECRETS.add(pair.slice(i + 1));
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
  SECRETS.add(r.json.data.recoveryCode);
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
  SECRETS.add(res.json.data.recoveryCode);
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


// ---------- slice 4 helpers ----------
const evRows = (id: string, rev: number) => sql`SELECT event_type, payload FROM room_events WHERE room_id = ${id} AND revision > ${rev} ORDER BY revision`;
const evOf = async (id: string, rev: number, type: string) => (await evRows(id, rev)).filter((e) => e.event_type === type);
const code = (r: Res) => r.json?.error?.code;
const approvalRoom = () => mkRoom({ guestApproval: true });
const approveOk = async (t: T, room: Room, pid: string) => t.status(await hostPost(room, `participants/${pid}/approve`), 200, "approve");
const pidState = (pid: string) => one(sql`SELECT approval, removed_at, role FROM participants WHERE id = ${pid}`);
const liveCreds = (pid: string) => count(sql`SELECT count(*)::int AS n FROM credentials WHERE participant_id = ${pid} AND revoked_at IS NULL`);
const liveCodes = (pid: string) => count(sql`SELECT count(*)::int AS n FROM recovery_codes WHERE participant_id = ${pid} AND used_at IS NULL`).catch(() => -1);
/** Everything a refused call must leave alone. */
const fp = async (room: Room) =>
  JSON.stringify({
    room: await roomRow(room.id),
    people: await sql`SELECT id, approval, removed_at FROM participants WHERE room_id = ${room.id} ORDER BY id`,
    rs: await sql`SELECT id, status, round FROM reservations WHERE room_id = ${room.id} ORDER BY id`,
    pb: await pbRow(room.id),
    creds: await count(sql`SELECT count(*)::int AS n FROM credentials WHERE room_id = ${room.id} AND revoked_at IS NULL`),
    ev: await eventCount(room.id),
    inv: await liveInvites(room.id),
  });
const ST = (room: Room, jar: Jar) => stageSnap(room, jar);
/** Settings the snapshot shows to the host. */
const hostSettings = async (room: Room) => (await hostSnap(room)).room.settings as Record<string, unknown>;
const bytes = (n: number, pad = " ") => pad.repeat(n);

// ---------- the seven routes under test ----------
interface Fx {
  room: Room;
  other: Room;
  guest: Guest;
  pending: Guest;
  gone: Guest;
  st: Jar;
  pendingRid: string;
}
async function mkFx(t: T, id: string): Promise<Fx> {
  const room = await approvalRoom();
  const guest = await mkGuest(room, "Gus");
  await approveOk(t, room, guest.pid);
  const gone = await mkGuest(room, "Gone");
  await approveOk(t, room, gone.pid);
  const pending = await mkGuest(room, "Pen");
  const r = await reserve(room, guest.jar, { videoId: vid("AC" + id) });
  t.status(r, 201, "fixture reserve");
  const st = await liveStage(room);
  t.status(await hostPost(room, `participants/${gone.pid}/remove`), 200, "fixture remove");
  if (id === "unlock") await setStatus(room.id, "LOCKED");
  const other = await mkRoom();
  return { room, other, guest, pending, gone, st, pendingRid: r.json?.data?.id };
}
interface RouteDef {
  id: string;
  path: (fx: { pending: Guest }) => string;
  body: unknown;
}
const ROUTES: RouteDef[] = [
  { id: "reject", path: (f) => `participants/${f.pending.pid}/reject`, body: {} },
  { id: "settings", path: () => "settings", body: { maxPending: 5 } },
  { id: "lock", path: () => "lock", body: {} },
  { id: "unlock", path: () => "unlock", body: {} },
  { id: "close", path: () => "close", body: {} },
  { id: "disconnect", path: () => "stage/disconnect", body: {} },
  { id: "clear", path: () => "queue/clear", body: {} },
];
const rp = (room: { id: string }, p: string) => `/api/rooms/${room.id}/${p}`;

// =====================================================================
// AC  access control: every route, every caller that is not the room's host
// =====================================================================
for (const r of ROUTES) {
  sc(`AC-${r.id}`, `${r.id}: guest/pending/removed/stage/stranger/other room's host are refused (guest 403, stranger 404), nothing changes`, async (t) => {
    const fx = await mkFx(t, r.id);
    const { room } = fx;
    const path = r.path(fx);
    const before = await fp(room);
    const stageToken = fx.st.tokenFor(room.id) ?? [...fx.st.cookies.values()][0];
    const stageAsPhone = jarWith(`birit_r_${room.id}`, stageToken);
    const otherHostAsHere = jarWith(`birit_r_${room.id}`, fx.other.host.tokenFor(fx.other.id));
    const forbidden: [string, Jar][] = [["approved guest", fx.guest.jar], ["pending guest", fx.pending.jar]];
    for (const [who, jar] of forbidden) {
      const x = await post(rp(room, path), { jar, body: r.body });
      t.status(x, 403, `${who} -> 403`);
      t.eq(code(x), "FORBIDDEN", `${who}: FORBIDDEN`);
      t.envelope(x, who);
    }
    const rm = await post(rp(room, path), { jar: fx.gone.jar, body: r.body });
    t.status(rm, 403, "removed guest -> 403");
    t.eq(code(rm), "REMOVED", "removed guest: REMOVED");
    const missing = await post(rp({ id: crypto.randomUUID() }, path), { jar: new Jar(), body: r.body });
    t.status(missing, 404, "unknown room -> 404");
    const callers: [string, Jar][] = [
      ["no cookie", new Jar()],
      ["stage cookie (its own name)", fx.st],
      ["other room's host (own cookie)", fx.other.host],
      ["other room's host token planted under this room's cookie name", otherHostAsHere],
      ["random cookie", jarWith(`birit_r_${room.id}`, "x".repeat(43))],
    ];
    for (const [who, jar] of callers) {
      const x = await post(rp(room, path), { jar, body: r.body });
      t.status(x, 404, `${who} -> 404 (stranger)`);
      t.envelope(x, who);
      t.eq([code(x), x.json?.error?.message], [code(missing), missing.json?.error?.message], `${who}: same body as a room that does not exist (no enumeration)`);
    }
    t.status(await post(rp(room, path), { jar: stageAsPhone, body: r.body }), [403, 404], "stage token under the phone cookie name refused");
    t.status(await post(`/api/rooms/not-a-uuid/${path}`, { jar: room.host, body: r.body }), 404, "non-uuid room id -> 404");
    t.eq(await fp(room), before, "no state change from any refusal (room, people, songs, playback, credentials, events)");
    t.eq((await snap(room, fx.guest.jar)).status, 200, "the guest is untouched");
    t.eq((await ST(room, fx.st)).status, 200, "the stage credential is untouched");
    t.eq((await snap(room, fx.pending.jar)).status, 200, "the pending guest is untouched");
  });
}

// =====================================================================
// HD  headers and bodies: Origin, Idempotency-Key, size
// =====================================================================
for (const r of ROUTES) {
  sc(`HD-${r.id}`, `${r.id}: missing/foreign Origin 403, missing/bad key 4xx, body over 8 KiB refused, nothing changes`, async (t) => {
    const fx = await mkFx(t, r.id);
    const { room } = fx;
    const path = r.path(fx);
    const before = await fp(room);
    const call = (o: Opts) => post(rp(room, path), { jar: room.host, body: r.body, ...o });
    for (const [label, origin] of [["none", null], ["foreign", "https://evil.example"], ["null", "null"], ["suffix lookalike", `${ORIGIN}.evil.example`], ["other port", "http://localhost:3131"]] as const) {
      const x = await call({ origin });
      t.status(x, 403, `Origin ${label} -> 403`);
      t.envelope(x, `Origin ${label}`);
    }
    t.status(await call({ idem: null }), "4xx", "no Idempotency-Key -> 4xx");
    t.status(await call({ idem: "short" }), "4xx", "key shorter than 8 chars -> 4xx");
    t.status(await call({ idem: "has spaces in it!" }), "4xx", "key with illegal characters -> 4xx");
    t.status(await call({ idem: "k".repeat(101) }), "4xx", "key longer than 100 -> 4xx");
    t.eq(await fp(room), before, "refused requests changed nothing");
    t.status(await post(rp(room, path), { jar: fx.guest.jar, body: r.body, origin: "https://evil.example" }), 403, "guest + foreign Origin -> 403");
    if (r.id === "settings") {
      const big = await call({ rawBody: JSON.stringify({ maxPending: 5, pad: "x".repeat(9000) }) });
      t.status(big, 413, "settings body over 8 KiB -> 413");
      t.eq(code(big), "TOO_LARGE", "TOO_LARGE");
      t.eq(await fp(room), before, "oversized settings body changed nothing");
      const raw = JSON.stringify({ maxPending: 5 });
      const atLimit = await call({ rawBody: raw + bytes(8192 - raw.length) });
      t.status(atLimit, 200, "body of exactly 8192 bytes is accepted");
      const over = await call({ rawBody: raw + bytes(8193 - raw.length) });
      t.status(over, 413, "body of 8193 bytes is refused");
    } else {
      const big = await call({ rawBody: bytes(9000) });
      t.ok(big.status < 500 && [200, 400, 413, 422].includes(big.status), `a 9000-byte body on a body-less route is ignored or refused, never 5xx (got ${big.status})`);
    }
  });
}

// =====================================================================
// RJ  reject: POST /api/rooms/[id]/participants/[pid]/reject
// =====================================================================
sc("RJ1", "reject a PENDING guest: 200, credential + recovery code dead, 403 REMOVED reason rejected, event, host list drops the row (15 s race)", async (t) => {
  const room = await approvalRoom();
  const ana = await mkGuest(room, "Ana");
  const luis = await mkGuest(room, "Luis");
  t.eq((await snap(room, room.host)).json.data.participants.filter((p: Json) => p.approval === "PENDING").length, 2, "host sees two pending");
  const sse = await openSse("RJ1", `/api/rooms/${room.id}/events`, ana.jar);
  t.eq(sse.status, 200, "pending guest's stream opens");
  const rev0 = await revOf(room);
  const codeBefore = (await hostSnap(room)).room.code;
  let res!: Res;
  const ev = await raced(sse.waitFor("session.revoked", (f) => f.event === "session.revoked"), async () => {
    res = await hostPost(room, `participants/${ana.pid}/reject`);
  });
  t.status(res, 200, "reject");
  t.ok(res.json?.data?.rejected === true, `body {data:{rejected:true}} (api.md lead; got ${res.text})`);
  t.eq(ev.json?.reason, "rejected", "session.revoked carries reason rejected");
  const s = await snap(room, ana.jar);
  t.status(s, 403, "rejected guest's cookie -> 403");
  t.eq(code(s), "REMOVED", "error code REMOVED");
  t.eq(s.json?.error?.details?.reason, "rejected", "envelope details.reason = rejected (R1)");
  t.envelope(s, "rejected envelope");
  t.status(await post(rp(room, `participants/${luis.pid}/approve`), { jar: ana.jar }), [401, 403], "rejected guest cannot act");
  t.status(await post(rp(room, "recover"), { body: { code: ana.recovery } }), 404, "recovery code dead");
  const re = await openSse("RJ1", `/api/rooms/${room.id}/events`, ana.jar);
  t.ok([401, 403].includes(re.status), `reconnect refused (got ${re.status})`);
  re.close();
  sse.close();
  const st = await pidState(ana.pid);
  t.eq([st.approval, !!st.removed_at], ["REJECTED", true], "row: approval REJECTED, removed_at set (R1)");
  t.eq(await liveCreds(ana.pid), 0, "all credentials revoked");
  const list = (await snap(room, room.host)).json.data.participants;
  t.ok(!list.some((p: Json) => p.id === ana.pid), "host list drops the rejected row");
  t.ok(list.some((p: Json) => p.id === luis.pid && p.approval === "PENDING"), "the other pending guest is untouched");
  t.eq((await snap(room, luis.jar)).status, 200, "other pending guest still reads");
  t.eq(await revOf(room), rev0 + 1, "exactly one revision");
  const e = await evRows(room.id, rev0);
  t.eq(e.map((x) => x.event_type), ["participant.removed"], "one event participant.removed");
  t.eq([e[0]?.payload?.participantId, e[0]?.payload?.reason], [ana.pid, "rejected"], "payload names the guest and reason rejected (R1)");
  t.eq((await hostSnap(room)).room.code, codeBefore, "a plain reject does not rotate the invite code");
  await approveOk(t, room, luis.pid);
  const page = await get(`/p/${room.id}`, { jar: ana.jar });
  t.ok(page.status < 500, `/p/[id] renders for the rejected cookie (got ${page.status})`);
  t.ok(/let you in/i.test(page.text), "/p/[id] shows the rejected screen so it survives reload (R1; copy H4-5 'The host didn't let you in')");
});

sc("RJ2", "reject: rejoin by link after a reject gives a NEW pending row; old credential stays dead", async (t) => {
  const room = await approvalRoom();
  const ana = await mkGuest(room, "Ana");
  t.status(await hostPost(room, `participants/${ana.pid}/reject`), 200, "reject");
  const stale = ana.jar.clone();
  const j = await post(rp(room, "join"), { jar: stale, body: { code: room.code, name: "Ana" } });
  t.status(j, 201, "rejoin with the code (plan Assumptions: rejoin gives a fresh PENDING row)");
  const me = (await snap(room, stale)).json?.data?.me;
  t.ok(me?.participantId && me.participantId !== ana.pid, "new participant id");
  t.eq(me?.approval, "PENDING", "fresh row is PENDING");
  t.status(await snap(room, jarWith(`birit_r_${room.id}`, ana.token)), 403, "the rejected credential stays dead");
  t.eq((await pidState(ana.pid)).approval, "REJECTED", "old row still REJECTED");
  const pend = (await snap(room, room.host)).json.data.participants.filter((p: Json) => p.approval === "PENDING");
  t.eq(pend.map((p: Json) => p.id), [me.participantId], "host sees only the new pending row");
});

sc("RJ3", "reject + regenerate (Also make a new invite code): old code dead, new code joins, rejected guest stays dead", async (t) => {
  const room = await approvalRoom();
  const ana = await mkGuest(room, "Ana");
  const old = room.code;
  t.status(await hostPost(room, `participants/${ana.pid}/reject`), 200, "reject");
  const g = await hostPost(room, "invite/regenerate");
  t.status(g, 200, "regenerate");
  const fresh = g.json?.data?.code;
  t.ok(fresh && fresh !== old, "new code");
  t.status(await post(rp(room, "join"), { body: { code: old, name: "Ana" } }), 404, "old code refused");
  t.status(await post(rp(room, "join"), { body: { code: fresh, name: "Ana" } }), 201, "new code joins");
  t.eq((await pidState(ana.pid)).approval, "REJECTED", "rejected row stays rejected");
  t.eq(await liveCreds(ana.pid), 0, "still no live credential");
});

sc("RJ4", "reject: approved guest 409 (use remove), host/stage/unknown/non-uuid/other room's pid, repeat and removed targets refused; nothing changes", async (t) => {
  const room = await approvalRoom();
  const gus = await mkGuest(room, "Gus");
  await approveOk(t, room, gus.pid);
  const gone = await mkGuest(room, "Gone");
  await approveOk(t, room, gone.pid);
  t.status(await hostPost(room, `participants/${gone.pid}/remove`), 200, "remove Gone");
  const rej = await mkGuest(room, "Rej");
  t.status(await hostPost(room, `participants/${rej.pid}/reject`), 200, "reject Rej");
  const st = await liveStage(room);
  const stagePid = (await pbRow(room.id)).stage_participant_id as string;
  const hostPid = await pidOf(room, room.host);
  const other = await approvalRoom();
  const otherPending = await mkGuest(other, "Elsewhere");
  const before = await fp(room);
  const beforeOther = await fp(other);
  const a = await hostPost(room, `participants/${gus.pid}/reject`);
  t.status(a, 409, "approved guest -> 409");
  t.envelope(a, "approved guest");
  t.eq(code(a), "NOT_PENDING", "NOT_PENDING (api.md lead)");
  t.status(await hostPost(room, `participants/${hostPid}/reject`), [403, 409], "host's own pid refused (403/409)");
  t.status(await hostPost(room, `participants/${stagePid}/reject`), [403, 404, 409], "the hidden stage seat is not a guest: refused");
  const unk = await hostPost(room, `participants/${crypto.randomUUID()}/reject`);
  t.status(unk, 404, "unknown pid -> 404");
  t.eq(code(unk), "PERSON_NOT_FOUND", "PERSON_NOT_FOUND");
  t.status(await hostPost(room, "participants/not-a-uuid/reject"), 404, "non-uuid pid -> 404");
  t.status(await hostPost(room, `participants/${otherPending.pid}/reject`), 404, "another room's pending guest -> 404");
  t.status(await hostPost(room, `participants/${rej.pid}/reject`), [404, 409], "already rejected -> 404/409");
  t.status(await hostPost(room, `participants/${gone.pid}/reject`), [404, 409], "removed -> 404/409");
  t.eq(await fp(room), before, "room unchanged by every refusal");
  t.eq(await fp(other), beforeOther, "other room unchanged");
  t.eq((await snap(room, gus.jar)).status, 200, "approved guest still in");
  t.eq((await ST(room, st)).status, 200, "stage still valid");
  t.eq((await snap(other, otherPending.jar)).status, 200, "other room's pending guest still pending");
});

sc("RJ5", "reject: same-key replay (one event), same key on another pid never silently applies, 3 parallel rejects, approve-vs-reject race stays consistent", async (t) => {
  const room = await approvalRoom();
  const a = await mkGuest(room, "A");
  const b = await mkGuest(room, "B");
  const k = key();
  const rev0 = await revOf(room);
  const r1 = await hostPost(room, `participants/${a.pid}/reject`, {}, { idem: k });
  const r2 = await hostPost(room, `participants/${a.pid}/reject`, {}, { idem: k });
  t.status(r1, 200, "first");
  t.status(r2, 200, "same-key replay");
  t.eq(r2.json, r1.json, "identical replay body");
  t.eq((await evOf(room.id, rev0, "participant.removed")).length, 1, "one event only");
  const r3 = await hostPost(room, `participants/${b.pid}/reject`, {}, { idem: k });
  if (r3.status === 200) t.eq((await pidState(b.pid)).approval, "REJECTED", "a 200 on another target means it was really rejected");
  else t.status(r3, 422, "key reuse on another target -> 422 (api.md IDEMPOTENCY_KEY_REUSED)");
  if (r3.status !== 200) t.eq((await pidState(b.pid)).approval, "PENDING", "the other target is untouched by a refused key reuse");
  const c = await mkGuest(room, "C");
  const rev1 = await revOf(room);
  const rs = await Promise.all([1, 2, 3].map(() => hostPost(room, `participants/${c.pid}/reject`)));
  t.ok(rs.filter((x) => x.status === 200).length >= 1 && rs.every((x) => x.status < 500), `parallel rejects: at least one 200, no 5xx (got ${rs.map((x) => x.status)})`);
  t.eq((await evOf(room.id, rev1, "participant.removed")).length, 1, "exactly one removal event");
  t.eq((await pidState(c.pid)).approval, "REJECTED", "rejected");
  const d = await mkGuest(room, "D");
  const [ap, rj] = await Promise.all([hostPost(room, `participants/${d.pid}/approve`), hostPost(room, `participants/${d.pid}/reject`)]);
  t.ok(ap.status < 500 && rj.status < 500, `approve vs reject race: no 5xx (${ap.status}, ${rj.status})`);
  const ds = await pidState(d.pid);
  const dc = await liveCreds(d.pid);
  t.ok((ds.approval === "APPROVED" && !ds.removed_at && dc >= 1) || (ds.approval === "REJECTED" && ds.removed_at && dc === 0), `race ends consistent (got ${ds.approval}, removed ${!!ds.removed_at}, creds ${dc})`);
});

// =====================================================================
// ST  settings: POST /api/rooms/[id]/settings
// =====================================================================
sc("ST1", "settings: each key changes the snapshot (host + guest) and its enforcement; others untouched; one revision + room.settings event each", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const base = await hostSettings(room);
  const rev0 = await revOf(room);
  const x = await hostPost(room, "settings", { reservationsOpen: false });
  t.status(x, 200, "reservationsOpen false");
  t.eq(await revOf(room), rev0 + 1, "one revision");
  const e = await evRows(room.id, rev0);
  t.eq(e.map((r) => r.event_type), ["room.settings"], "event room.settings");
  t.ok(e[0]?.payload && JSON.stringify(e[0].payload).includes("reservationsOpen"), "payload names the changed key");
  t.ok(!JSON.stringify(e[0]?.payload).includes("queueMode"), "payload carries only the changed keys (api.md lead)");
  let s = await hostSettings(room);
  t.eq(s.reservationsOpen, false, "host snapshot shows it");
  t.eq((await snap(room, gus.jar)).json.data.room.settings.reservationsOpen, false, "guest snapshot shows it");
  t.eq({ ...s, reservationsOpen: true }, base, "no other setting moved");
  const r = await reserve(room, gus.jar, { videoId: vid("ST1a") });
  t.status(r, 409, "guest reserve refused");
  t.eq(code(r), "RESERVATIONS_CLOSED", "RESERVATIONS_CLOSED");
  t.status(await hostPost(room, "settings", { reservationsOpen: true }), 200, "reopen");
  t.status(await reserve(room, gus.jar, { videoId: vid("ST1b") }), 201, "reserve works again");
  t.status(await hostPost(room, "settings", { guestApproval: true }), 200, "guestApproval on");
  t.eq((await hostSettings(room)).guestApproval, true, "snapshot guestApproval true");
  const n = await mkGuest(room, "Newbie");
  t.eq((await snap(room, n.jar)).json.data.me.approval, "PENDING", "a new join is PENDING");
  t.status(await hostPost(room, "settings", { guestApproval: false }), 200, "guestApproval off");
  t.eq((await snap(room, n.jar)).json.data.me.approval, "PENDING", "approval off leaves the waiting guest waiting (R6)");
  const n2 = await mkGuest(room, "Newer");
  t.eq((await snap(room, n2.jar)).json.data.me.approval, "APPROVED", "a join after approval off is APPROVED");
  t.status(await hostPost(room, "settings", { maxPending: 1 }), 200, "maxPending 1");
  t.eq((await hostSettings(room)).maxPending, 1, "snapshot maxPending 1");
  const lim = await reserve(room, gus.jar, { videoId: vid("ST1c") });
  t.status(lim, 409, "guest at the limit refused (already holds 1)");
  t.eq(code(lim), "LIMIT_REACHED", "LIMIT_REACHED");
  t.status(await reserve(room, room.host, { videoId: vid("ST1d") }), 201, "host bypasses the limit (plan Assumptions)");
  t.status(await hostPost(room, "settings", { maxPending: 10 }), 200, "maxPending 10");
  t.eq((await hostSettings(room)).maxPending, 10, "snapshot maxPending 10");
  t.status(await reserve(room, gus.jar, { videoId: vid("ST1e") }), 201, "limit raised: reserve works");
  const all = await hostPost(room, "settings", { reservationsOpen: false, guestApproval: true, maxPending: 4 });
  t.status(all, 200, "three keys in one patch");
  const s3 = await hostSettings(room);
  t.eq([s3.reservationsOpen, s3.guestApproval, s3.maxPending], [false, true, 4], "all three applied");
  t.eq([s3.queueMode, s3.countdownS, s3.autoAdvance, s3.guestPlayback], [base.queueMode, base.countdownS, base.autoAdvance, base.guestPlayback], "unexposed settings untouched (plan: stored defaults kept)");
});

sc("ST2", "settings: lowering maxPending never cancels songs (R6); no-op patch is fine", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  for (const l of ["a", "b", "c"]) t.status(await reserve(room, gus.jar, { videoId: vid("ST2" + l) }), 201, `reserve ${l}`);
  t.status(await hostPost(room, "settings", { maxPending: 1 }), 200, "lower to 1");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING'`), 3, "all three songs still PENDING");
  t.eq((await queueOf(room, gus.jar)).length, 3, "queue unchanged");
  const same = await hostPost(room, "settings", { maxPending: 1 });
  t.status(same, 200, "same value again");
  t.eq((await hostSettings(room)).maxPending, 1, "still 1");
});

sc("ST3", "settings validation: unknown keys, queueMode, lock/status, other stored keys, bad values and types refused; nothing applied", async (t) => {
  const room = await mkRoom();
  await mkGuest(room, "Gus");
  const before = await fp(room);
  const bad: [string, unknown][] = [
    ["unknown key", { foo: 1 }],
    ["unknown + valid key (atomic)", { maxPending: 5, foo: 1 }],
    ["queueMode (own route, R6)", { queueMode: "fifo" }],
    ["queueMode with valid key", { queueMode: "fifo", maxPending: 5 }],
    ["locked", { locked: true }],
    ["status", { status: "LOCKED" }],
    ["autoAdvance (not exposed)", { autoAdvance: false }],
    ["guestPlayback (not exposed)", { guestPlayback: true }],
    ["countdownS (not exposed)", { countdownS: 3 }],
    ["name", { name: "Hijack" }],
    ["maxPending 0", { maxPending: 0 }],
    ["maxPending 11", { maxPending: 11 }],
    ["maxPending -1", { maxPending: -1 }],
    ["maxPending 1.5", { maxPending: 1.5 }],
    ["maxPending '5'", { maxPending: "5" }],
    ["maxPending null", { maxPending: null }],
    ["maxPending 1e9", { maxPending: 1e9 }],
    ["maxPending true", { maxPending: true }],
    ["maxPending array", { maxPending: [5] }],
    ["reservationsOpen 'false'", { reservationsOpen: "false" }],
    ["reservationsOpen 0", { reservationsOpen: 0 }],
    ["reservationsOpen null", { reservationsOpen: null }],
    ["guestApproval 'yes'", { guestApproval: "yes" }],
    ["guestApproval 1", { guestApproval: 1 }],
    ["__proto__ key", JSON.parse('{"__proto__":{"maxPending":9}}')],
    ["array body", []],
    ["null body", null],
    ["string body", "maxPending"],
    ["number body", 5],
  ];
  for (const [label, body] of bad) {
    const x = await hostPost(room, "settings", body);
    t.status(x, [400, 422], `${label} -> 400/422`);
    t.envelope(x, label);
  }
  const empty = await hostPost(room, "settings", {});
  t.status(empty, [400, 422], "empty object -> 4xx (api.md: at least one key; spec only says partial)");
  const nobody = await post(rp(room, "settings"), { jar: room.host });
  t.status(nobody, [400, 422], "no body at all -> 4xx");
  const badJson = await post(rp(room, "settings"), { jar: room.host, rawBody: "{maxPending:" });
  t.status(badJson, 400, "malformed JSON -> 400");
  t.eq(code(badJson), "BAD_JSON", "BAD_JSON");
  t.eq(await fp(room), before, "not one refused patch changed anything (room, settings, revision, events)");
  for (const v of [1, 10]) t.status(await hostPost(room, "settings", { maxPending: v }), 200, `boundary maxPending ${v} accepted`);
  t.eq((await hostSettings(room)).maxPending, 10, "last boundary applied");
});

sc("ST4", "settings: in a LOCKED room status stays LOCKED; in a CLOSED room refused; concurrent patches of different keys all land", async (t) => {
  const room = await mkRoom();
  t.status(await hostPost(room, "lock"), 200, "lock");
  t.status(await hostPost(room, "settings", { guestApproval: true }), 200, "settings while locked");
  t.eq((await hostSnap(room)).room.status, "LOCKED", "status still LOCKED (a settings patch must not clobber it)");
  t.status(await hostPost(room, "unlock"), 200, "unlock");
  t.eq((await hostSettings(room)).guestApproval, true, "unlock keeps the settings");
  const [a, b, c] = await Promise.all([hostPost(room, "settings", { reservationsOpen: false }), hostPost(room, "settings", { guestApproval: false }), hostPost(room, "settings", { maxPending: 7 })]);
  t.eq([a.status, b.status, c.status], [200, 200, 200], "three parallel patches");
  const s = await hostSettings(room);
  t.eq([s.reservationsOpen, s.guestApproval, s.maxPending], [false, false, 7], "all three keys landed (no lost update)");
  const r = await roomRow(room.id);
  t.eq(r.revision, (await eventCount(room.id)), "revision stays gap-free (one event per revision)");
  t.status(await hostPost(room, "close"), 200, "close");
  const before = await fp(room);
  const x = await hostPost(room, "settings", { maxPending: 2 });
  t.status(x, 409, "settings in a closed room -> 409");
  t.eq(code(x), "ROOM_CLOSED", "ROOM_CLOSED");
  t.eq(await fp(room), before, "nothing changed");
});

sc("ST5", "settings: same-key replay applies once; same key with another body never half-applies", async (t) => {
  const room = await mkRoom();
  const k = key();
  const rev0 = await revOf(room);
  const a = await hostPost(room, "settings", { maxPending: 6 }, { idem: k });
  const b = await hostPost(room, "settings", { maxPending: 6 }, { idem: k });
  t.status(a, 200, "first");
  t.status(b, 200, "replay");
  t.eq(b.json, a.json, "identical replay");
  t.eq(await revOf(room), rev0 + 1, "one revision for two sends");
  const c = await hostPost(room, "settings", { maxPending: 8 }, { idem: k });
  const now = (await hostSettings(room)).maxPending;
  if (c.status === 200) t.ok(now === 6 || now === 8, "a 200 means state is one of the two bodies");
  else t.status(c, 422, "key reuse with another body -> 422");
  if (c.status === 200 && now === 6) t.ok(c.json?.data?.maxPending === undefined || c.json.data.maxPending === 6, "replayed answer describes the applied state (6), not the unapplied body");
});

// =====================================================================
// LK  lock / unlock
// =====================================================================
sc("LK1", "lock: 200, LOCKED in snapshots, new join ROOM_LOCKED, existing guests keep working (read, reserve, recover, stream), event, one revision", async (t) => {
  const room = await approvalRoom();
  const gus = await mkGuest(room, "Gus");
  await approveOk(t, room, gus.pid);
  const pen = await mkGuest(room, "Pen");
  const sse = await openSse("LK1", `/api/rooms/${room.id}/events`, gus.jar);
  const rev0 = await revOf(room);
  const stBefore = await hostSettings(room);
  let x!: Res;
  const ev = await raced(sse.waitFor("room.locked change", isType("room.locked")), async () => {
    x = await hostPost(room, "lock");
  });
  t.status(x, 200, "lock");
  t.ok(x.json?.data?.locked === true, `body {data:{locked:true}} (api.md lead; got ${x.text})`);
  t.ok(ev, "open guest stream hears room.locked");
  sse.close();
  t.eq(await revOf(room), rev0 + 1, "one revision");
  t.eq((await evRows(room.id, rev0)).map((e) => e.event_type), ["room.locked"], "event room.locked");
  t.eq((await hostSnap(room)).room.status, "LOCKED", "host sees LOCKED");
  t.eq((await snap(room, gus.jar)).json.data.room.status, "LOCKED", "guest sees LOCKED");
  t.eq(await hostSettings(room), stBefore, "settings untouched");
  const j = await post(rp(room, "join"), { body: { code: room.code, name: "Late" } });
  t.status(j, 403, "new join refused");
  t.eq(code(j), "ROOM_LOCKED", "ROOM_LOCKED");
  t.eq(await peopleCount(room.id), 3, "no participant created");
  t.eq((await snap(room, gus.jar)).status, 200, "existing guest reads");
  t.status(await reserve(room, gus.jar, { videoId: vid("LK1") }), 201, "existing guest can still reserve (lock does not stop reservations)");
  t.status(await post(rp(room, "recover"), { body: { code: gus.recovery } }), 200, "existing guest can recover their session");
  t.eq((await snap(room, pen.jar)).status, 200, "pending guest still reads");
  t.status(await hostPost(room, `participants/${pen.pid}/approve`), 200, "host can still approve while locked");
  const again = await hostPost(room, "lock");
  t.ok([200, 409].includes(again.status), `second lock (new key) is 200 or 409 (got ${again.status})`);
  t.eq((await hostSnap(room)).room.status, "LOCKED", "still LOCKED");
});

sc("LK2", "unlock: 200, OPEN again, joins work, event; unlock of an open room is harmless; a stale-removed guest cannot join while locked", async (t) => {
  const room = await mkRoom();
  const gone = await mkGuest(room, "Gone");
  t.status(await hostPost(room, `participants/${gone.pid}/remove`), 200, "remove");
  t.status(await hostPost(room, "lock"), 200, "lock");
  t.status(await post(rp(room, "join"), { jar: gone.jar.clone(), body: { code: room.code, name: "Gone" } }), 403, "removed guest cannot rejoin while locked");
  const rev0 = await revOf(room);
  const x = await hostPost(room, "unlock");
  t.status(x, 200, "unlock");
  t.ok(x.json?.data?.locked === false, `body {data:{locked:false}} (api.md lead; got ${x.text})`);
  t.eq((await hostSnap(room)).room.status, "OPEN", "OPEN");
  t.eq((await evRows(room.id, rev0)).map((e) => e.event_type), ["room.unlocked"], "event room.unlocked");
  t.status(await post(rp(room, "join"), { body: { code: room.code, name: "Late" } }), 201, "join works again");
  const rev1 = await revOf(room);
  const u2 = await hostPost(room, "unlock");
  t.ok([200, 409].includes(u2.status), `unlock of an open room: 200 or 409 (got ${u2.status})`);
  t.eq((await hostSnap(room)).room.status, "OPEN", "still OPEN");
  t.ok((await revOf(room)) <= rev1 + 1, "at most one extra revision");
});

sc("LK3", "lock/unlock/close state machine: a CLOSED room can never be locked or unlocked back to OPEN", async (t) => {
  const room = await mkRoom();
  t.status(await hostPost(room, "close"), 200, "close");
  const before = await fp(room);
  for (const p of ["lock", "unlock"]) {
    const x = await hostPost(room, p);
    t.status(x, 409, `${p} on a closed room -> 409`);
    t.eq(code(x), "ROOM_CLOSED", `${p}: ROOM_CLOSED`);
  }
  t.eq((await hostSnap(room)).room.status, "CLOSED", "still CLOSED");
  t.eq(await fp(room), before, "nothing changed");
});

sc("LK4", "lock/unlock replay and races: same key once; parallel lock+unlock end consistent with the last event", async (t) => {
  const room = await mkRoom();
  const k = key();
  const rev0 = await revOf(room);
  const a = await hostPost(room, "lock", {}, { idem: k });
  const b = await hostPost(room, "lock", {}, { idem: k });
  t.eq([a.status, b.status], [200, 200], "lock + same-key replay");
  t.eq(b.json, a.json, "identical replay");
  t.eq((await evOf(room.id, rev0, "room.locked")).length, 1, "one lock event");
  const k2 = key();
  await hostPost(room, "unlock", {}, { idem: k2 });
  const rev1 = await revOf(room);
  const u = await hostPost(room, "unlock", {}, { idem: k2 });
  t.status(u, 200, "unlock replay");
  t.eq(await revOf(room), rev1, "replay emitted nothing");
  const rs = await Promise.all([hostPost(room, "lock"), hostPost(room, "unlock"), hostPost(room, "lock"), hostPost(room, "unlock"), hostPost(room, "lock"), hostPost(room, "unlock")]);
  t.ok(rs.every((x) => x.status < 500), `no 5xx (${rs.map((x) => x.status)})`);
  const last = (await sql`SELECT event_type FROM room_events WHERE room_id = ${room.id} AND event_type IN ('room.locked','room.unlocked') ORDER BY revision DESC LIMIT 1`)[0]?.event_type;
  t.eq((await roomRow(room.id)).status, last === "room.locked" ? "LOCKED" : "OPEN", "final status matches the last lock/unlock event");
  const gaps = await sql`SELECT count(*)::int AS n, max(revision)::int AS m FROM room_events WHERE room_id = ${room.id}`;
  t.eq(gaps[0].n, gaps[0].m, "revisions gap-free");
});

// =====================================================================
// CL  close: POST /api/rooms/[id]/close
// =====================================================================
sc("CL1", "close: 200, CLOSED + IDLE, lease cleared, everyone still reads (pending too), joins and every mutation refused, event, nothing else moves (15 s race)", async (t) => {
  const room = await approvalRoom();
  const gus = await mkGuest(room, "Gus");
  await approveOk(t, room, gus.pid);
  const pen = await mkGuest(room, "Pen");
  const mine = await reserveOk(t, room, gus.jar, "CL1a");
  await reserveOk(t, room, gus.jar, "CL1b");
  const stg = await liveStage(room);
  const run = await startPlaying(t, room, stg);
  t.eq(await stateOf(room), "PLAYING", "fixture: PLAYING");
  const sse = await openSse("CL1", `/api/rooms/${room.id}/events`, gus.jar);
  const rev0 = await revOf(room);
  let x!: Res;
  const ev = await raced(sse.waitFor("room.closed change", isType("room.closed")), async () => {
    x = await hostPost(room, "close");
  });
  sse.close();
  t.status(x, 200, "close");
  t.ok(x.json?.data?.closed === true, `body {data:{closed:true}} (api.md lead; got ${x.text})`);
  t.ok(ev, "open guest stream hears room.closed");
  t.eq((await evOf(room.id, rev0, "room.closed")).length, 1, "one room.closed event");
  t.ok((await revOf(room)) >= rev0 + 1, "revision moved");
  t.eq((await roomRow(room.id)).status, "CLOSED", "rooms.status CLOSED");
  const h = await hostSnap(room);
  t.eq([h.room.status, h.playback?.state], ["CLOSED", "IDLE"], "host snapshot: CLOSED, playback IDLE");
  const pb = await pbRow(room.id);
  t.eq([pb.state, pb.lease_expires_at], ["IDLE", null], "playback row IDLE, stage lease cleared");
  for (const [who, jar] of [["host", room.host], ["guest", gus.jar], ["pending guest", pen.jar]] as const) {
    const s = await snap(room, jar);
    t.status(s, 200, `${who} can still read the room (R5)`);
    t.eq(s.json?.data?.room?.status, "CLOSED", `${who} snapshot room.status CLOSED (R5: pending guests also see ended)`);
  }
  const before = await fp(room);
  const j = await post(rp(room, "join"), { body: { code: room.code, name: "Late" } });
  t.status(j, 409, "join -> 409");
  t.eq(code(j), "ROOM_CLOSED", "ROOM_CLOSED");
  const rsv = await reserve(room, gus.jar, { videoId: vid("CL1x") });
  t.status(rsv, 409, "guest reserve -> 409 (slice 2 R12)");
  t.eq(code(rsv), "ROOM_CLOSED", "ROOM_CLOSED");
  t.status(await reserve(room, room.host, { videoId: vid("CL1y") }), 409, "host reserve -> 409");
  const refused: [string, unknown, Jar][] = [
    ["settings", { maxPending: 2 }, room.host],
    ["lock", {}, room.host],
    ["unlock", {}, room.host],
    ["queue/clear", {}, room.host],
    ["queue/mode", { mode: "fifo" }, room.host],
    ["stage/disconnect", {}, room.host],
    ["invite/regenerate", {}, room.host],
    [`participants/${pen.pid}/approve`, {}, room.host],
    [`participants/${pen.pid}/reject`, {}, room.host],
    [`participants/${gus.pid}/remove`, {}, room.host],
    ["playback/skip", { reservationId: mine.id }, room.host],
    [`reservations/${mine.id}/cancel`, {}, gus.jar],
  ];
  for (const [p, body, jar] of refused) {
    const r = await post(rp(room, p), { jar, body });
    t.status(r, "4xx", `${p} after close -> refused`);
    t.envelope(r, p);
  }
  const pairing = await hostPost(room, "stage/pairing");
  t.status(pairing, "4xx", "stage/pairing after close -> refused (api.md: 'Changes are refused after this'; plan 4.7)");
  if (pairing.status < 300) t.status(await post("/api/stage/pair", { body: { code: pairing.json.data.code } }), "4xx", "a code issued in a closed room still cannot be redeemed");
  await sql`DELETE FROM stage_pairings WHERE room_id = ${room.id}`;
  t.eq(await fp(room), before, "refused calls changed nothing");
  const hb = await stPost(room, stg, "heartbeat");
  t.ok(hb.status < 500, "stage heartbeat after close: not 5xx");
  await rep(room, stg, { kind: "ended", runNo: run, positionS: 100 });
  const pb2 = await pbRow(room.id);
  t.eq([pb2.state, pb2.lease_expires_at], ["IDLE", null], "stage cannot revive playback or re-take the lease after close");
  const ss = await stageSnap(room, stg);
  if (ss.status === 200) t.eq(ss.json?.data?.room?.status, "CLOSED", "stage snapshot says CLOSED (stage shows its closed screen)");
  else t.status(ss, "4xx", "stage snapshot refused");
});

sc("CL2", "close: same-key replay identical; second close with a new key is 200 or 409 and changes nothing; concurrent closes make one event", async (t) => {
  const room = await mkRoom();
  const k = key();
  const rev0 = await revOf(room);
  const a = await hostPost(room, "close", {}, { idem: k });
  const b = await hostPost(room, "close", {}, { idem: k });
  t.eq([a.status, b.status], [200, 200], "close + same-key replay");
  t.eq(b.json, a.json, "identical replay body");
  t.eq((await evOf(room.id, rev0, "room.closed")).length, 1, "one event");
  const rev1 = await revOf(room);
  const c = await hostPost(room, "close");
  t.ok([200, 409].includes(c.status), `second close, new key: 200 (idempotent) or 409 ROOM_CLOSED (got ${c.status})`);
  t.eq((await evOf(room.id, rev0, "room.closed")).length, 1, "still one room.closed event");
  t.eq(await revOf(room), rev1, "no revision for the second close");
  t.eq((await roomRow(room.id)).status, "CLOSED", "still CLOSED");
  const r2 = await mkRoom();
  const rs = await Promise.all([1, 2, 3, 4].map(() => hostPost(r2, "close")));
  t.ok(rs.every((x) => x.status < 500) && rs.some((x) => x.status === 200), `parallel closes: >=1 200, no 5xx (${rs.map((x) => x.status)})`);
  t.eq((await evOf(r2.id, 0, "room.closed")).length, 1, "exactly one room.closed event");
});

sc("CL3", "close with no playback/queue and a LOCKED room: CLOSED; reservations that were waiting are left readable", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const r = await reserveOk(t, room, gus.jar, "CL3");
  t.status(await hostPost(room, "lock"), 200, "lock");
  t.status(await hostPost(room, "close"), 200, "close a locked room");
  t.eq((await hostSnap(room)).room.status, "CLOSED", "CLOSED (lock does not block close)");
  t.eq((await queueOf(room, gus.jar)).length, 1, "the guest still sees the queue");
  t.ok(r.id, "fixture");
});

// =====================================================================
// DS  stage disconnect: POST /api/rooms/[id]/stage/disconnect
// =====================================================================
sc("DS1", "disconnect a live stage: 200, old cookie refused with reason disconnected, stream revoked, lease cleared, playback state kept, event; re-pair works (15 s race)", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  await reserveOk(t, room, gus.jar, "DS1a");
  await reserveOk(t, room, gus.jar, "DS1b");
  const old = await liveStage(room);
  const oldPid = (await pbRow(room.id)).stage_participant_id as string;
  await startPlaying(t, room, old);
  const pbBefore = await pbRow(room.id);
  const qBefore = await sql`SELECT id, status FROM reservations WHERE room_id = ${room.id} ORDER BY id`;
  const sse = await openSse("DS1", stPath(room, "events"), old);
  t.eq(sse.status, 200, "stage stream opens");
  const rev0 = await revOf(room);
  let x!: Res;
  const ev = await raced(sse.waitFor("session.revoked", (f) => f.event === "session.revoked"), async () => {
    x = await hostPost(room, "stage/disconnect");
  });
  sse.close();
  t.status(x, 200, "disconnect");
  t.ok(x.json?.data?.disconnected === true, `body {data:{disconnected:true}} (api.md lead; got ${x.text})`);
  t.eq(ev.json?.reason, "disconnected", "session.revoked reason disconnected (R4)");
  const s = await stageSnap(room, old);
  t.status(s, [401, 403], "old stage cookie refused on snapshot (plan Done-when: 401; R4: 403 REMOVED)");
  t.eq(s.json?.error?.details?.reason, "disconnected", "envelope carries reason disconnected so the stage can say so (R4)");
  t.status(await stPost(room, old, "start"), [401, 403], "old cookie cannot Start");
  t.status(await stPost(room, old, "heartbeat"), [401, 403], "old cookie heartbeat refused");
  t.status(await rep(room, old, { kind: "playing", runNo: pbBefore.run_no, positionS: 5, durationS: 200 }), [401, 403], "old cookie report refused");
  const sre = await openSse("DS1", stPath(room, "events"), old);
  t.ok([401, 403].includes(sre.status), `old cookie stream refused (got ${sre.status})`);
  sre.close();
  const pb = await pbRow(room.id);
  t.eq(pb.lease_expires_at, null, "lease cleared");
  t.eq([pb.state, pb.reservation_id, pb.run_no], [pbBefore.state, pbBefore.reservation_id, pbBefore.run_no], "playback state kept (Assumptions: re-pairing resumes like a lease lapse)");
  t.eq(JSON.stringify(await sql`SELECT id, status FROM reservations WHERE room_id = ${room.id} ORDER BY id`), JSON.stringify(qBefore), "no reservation changed");
  const ps = await pidState(oldPid);
  t.ok(ps.removed_at, "stage seat marked removed");
  t.eq(await liveCreds(oldPid), 0, "stage credential revoked");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'STAGE' AND removed_at IS NULL`), 0, "no live stage seat");
  const e = await evRows(room.id, rev0);
  t.ok(e.some((r) => r.event_type === "participant.removed" && r.payload?.participantId === oldPid && r.payload?.reason === "disconnected"), `participant.removed {participantId: stage, reason: disconnected} (got ${e.map((r) => r.event_type)})`);
  t.eq((await hostSnap(room)).playback?.stage, "none", "host sees stage none");
  t.eq((await snap(room, gus.jar)).status, 200, "guests untouched");
  const again = await pairStage(room);
  t.status(await stPost(room, again.jar, "start"), 200, "re-paired stage can Start");
  t.eq((await ST(room, again.jar)).status, 200, "re-paired stage reads its snapshot");
  t.eq((await hostSnap(room)).playback?.stage, "connected", "host sees stage connected");
  t.status(await stageSnap(room, old), [401, 403], "the old cookie stays dead after re-pairing");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'STAGE' AND removed_at IS NULL`), 1, "one live stage seat");
});

sc("DS2", "disconnect with no stage, and with a paired-but-not-started stage, and twice", async (t) => {
  const room = await mkRoom();
  const rev0 = await revOf(room);
  const none = await hostPost(room, "stage/disconnect");
  t.status(none, 200, "no stage -> 200 (api.md lead; nothing to refuse)");
  t.ok(none.json?.data?.disconnected === false, `disconnected:false (got ${none.text})`);
  t.eq(await revOf(room), rev0, "no revision, no event");
  const { jar } = await pairStage(room);
  t.eq((await ST(room, jar)).status, 200, "paired stage reads");
  const x = await hostPost(room, "stage/disconnect");
  t.status(x, 200, "disconnect a paired stage");
  t.ok(x.json?.data?.disconnected === true, "disconnected:true");
  t.status(await stageSnap(room, jar), [401, 403], "its cookie is dead");
  t.eq((await hostSnap(room)).playback?.stage, "none", "stage none");
  const rev1 = await revOf(room);
  const y = await hostPost(room, "stage/disconnect");
  t.status(y, 200, "second disconnect (new key)");
  t.ok(y.json?.data?.disconnected === false, "second says disconnected:false");
  t.eq(await revOf(room), rev1, "second changed nothing");
  const live = await liveStage(room);
  const k = key();
  const a = await hostPost(room, "stage/disconnect", {}, { idem: k });
  const rev2 = await revOf(room);
  const b = await hostPost(room, "stage/disconnect", {}, { idem: k });
  t.eq([a.status, b.status], [200, 200], "same-key replay");
  t.eq(b.json, a.json, "identical replay body");
  t.eq(await revOf(room), rev2, "replay emitted nothing");
  t.status(await stageSnap(room, live), [401, 403], "live stage dead");
  const pairing = await hostPost(room, "stage/pairing");
  t.status(pairing, [200, 201], "host can ask for a new pairing code afterwards");
});

sc("DS3", "disconnect: replay does not kill a stage that paired afterwards; parallel disconnects end with no stage and one event", async (t) => {
  const room = await mkRoom();
  await liveStage(room);
  const k = key();
  const a = await hostPost(room, "stage/disconnect", {}, { idem: k });
  t.status(a, 200, "disconnect");
  const fresh = await liveStage(room);
  const b = await hostPost(room, "stage/disconnect", {}, { idem: k });
  t.status(b, 200, "replay");
  t.eq(b.json, a.json, "replay returns the stored answer");
  t.eq((await ST(room, fresh)).status, 200, "the stage that paired after the first disconnect is NOT killed by the replay");
  const rev0 = await revOf(room);
  const rs = await Promise.all([1, 2, 3].map(() => hostPost(room, "stage/disconnect")));
  t.ok(rs.every((x) => x.status === 200), `parallel: all 200 (${rs.map((x) => x.status)})`);
  t.eq(rs.filter((x) => x.json?.data?.disconnected === true).length, 1, "exactly one reports disconnected:true");
  t.eq((await evOf(room.id, rev0, "participant.removed")).length, 1, "one removal event");
  t.status(await stageSnap(room, fresh), [401, 403], "stage dead");
});

// =====================================================================
// QC  queue clear: POST /api/rooms/[id]/queue/clear
// =====================================================================
sc("QC1", "clear: PENDING + NEEDS_REPLACEMENT cancelled, CALLED kept, finished rows untouched, count returned, event, activeSongs follow", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const bob = await mkGuest(room, "Bob");
  const g1 = await reserveOk(t, room, gus.jar, "QC1a");
  const g2 = await reserveOk(t, room, gus.jar, "QC1b");
  const b1 = await reserveOk(t, room, bob.jar, "QC1c");
  const nr = await seedRow(room, bob.pid, "QC1n", "NEEDS_REPLACEMENT");
  const done = [await seedRow(room, gus.pid, "QC1d", "COMPLETED"), await seedRow(room, gus.pid, "QC1e", "SKIPPED"), await seedRow(room, gus.pid, "QC1f", "FAILED"), await seedRow(room, gus.pid, "QC1g", "CANCELLED")];
  await liveStage(room);
  t.eq(await rstatus(g1.id), "CALLED", "fixture: first song CALLED");
  const rev0 = await revOf(room);
  const pbBefore = await pbRow(room.id);
  const x = await hostPost(room, "queue/clear");
  t.status(x, 200, "clear");
  t.eq(x.json?.data?.cleared, 3, `cleared 3 (PENDING g2, b1 + NEEDS_REPLACEMENT) (got ${x.text})`);
  t.eq(await rstatus(g1.id), "CALLED", "CALLED kept");
  for (const [label, r] of [["g2", g2], ["b1", b1], ["needs-replacement", nr]] as const) {
    const row = await dbRow(r.id);
    t.eq(row.status, "CANCELLED", `${label} CANCELLED`);
    t.ok(row.finished_at, `${label} finished_at set`);
  }
  t.eq(JSON.stringify(await Promise.all(done.map((d) => rstatus(d.id)))), JSON.stringify(["COMPLETED", "SKIPPED", "FAILED", "CANCELLED"]), "finished rows untouched");
  const pbAfter = await pbRow(room.id);
  t.eq([pbAfter.state, pbAfter.reservation_id], [pbBefore.state, pbBefore.reservation_id], "playback untouched");
  const ev = await evOf(room.id, rev0, "queue.cleared");
  t.eq(ev.length, 1, "one queue.cleared event");
  t.eq(ev[0]?.payload?.count, 3, "event count 3");
  t.eq(await revOf(room), rev0 + 1, "one revision");
  const h = await hostSnap(room);
  t.eq(h.queue.map((q: Json) => labelOf(q.videoId)), ["QC1a"], "queue shows only the CALLED song");
  const act = Object.fromEntries(h.participants.map((p: Json) => [p.name, p.activeSongs]));
  t.eq([act.Gus, act.Bob], [1, 0], "activeSongs follow (Gus 1 CALLED, Bob 0)");
  t.eq((await snap(room, bob.jar)).json.data.mine.filter((m: Json) => m.status === "PENDING").length, 0, "Bob's songs list has nothing waiting");
  t.status(await reserve(room, bob.jar, { videoId: vid("QC1h") }), 201, "reserving works again after a clear");
});

sc("QC2", "clear while a song is PLAYING: it keeps playing; empty queue clears 0", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const a = await reserveOk(t, room, gus.jar, "QC2a");
  const b = await reserveOk(t, room, gus.jar, "QC2b");
  const st = await liveStage(room);
  await startPlaying(t, room, st);
  t.eq(await stateOf(room), "PLAYING", "fixture PLAYING");
  const x = await hostPost(room, "queue/clear");
  t.eq([x.status, x.json?.data?.cleared], [200, 1], `cleared 1 (got ${x.text})`);
  t.eq([await rstatus(a.id), await rstatus(b.id)], ["PLAYING", "CANCELLED"], "PLAYING kept, waiting one cancelled");
  t.eq(await stateOf(room), "PLAYING", "playback still PLAYING");
  const empty = await hostPost(room, "queue/clear");
  t.status(empty, 200, "clearing a queue with nothing waiting is not an error (api.md lead; UI disables the button)");
  t.eq(empty.json?.data?.cleared, 0, "cleared 0");
  t.eq(await rstatus(a.id), "PLAYING", "still PLAYING");
  const room2 = await mkRoom();
  const e = await hostPost(room2, "queue/clear");
  t.eq([e.status, e.json?.data?.cleared], [200, 0], "brand-new room: 200, cleared 0");
});

sc("QC3", "clear: same-key replay does not cancel songs reserved afterwards; parallel clears count each song once", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const bob = await mkGuest(room, "Bob");
  await reserveOk(t, room, gus.jar, "QC3a");
  await reserveOk(t, room, bob.jar, "QC3b");
  const k = key();
  const a = await hostPost(room, "queue/clear", {}, { idem: k });
  t.eq(a.json?.data?.cleared, 2, "cleared 2");
  const later = await reserveOk(t, room, gus.jar, "QC3c");
  const rev0 = await revOf(room);
  const b = await hostPost(room, "queue/clear", {}, { idem: k });
  t.status(b, 200, "replay");
  t.eq(b.json, a.json, "replay returns the stored answer");
  t.eq(await rstatus(later.id), "PENDING", "the song reserved after the first clear survives the replay");
  t.eq(await revOf(room), rev0, "replay emitted nothing");
  for (const l of ["d", "e", "f", "g"]) await reserveOk(t, room, l.charCodeAt(0) % 2 ? gus.jar : bob.jar, "QC3" + l);
  const waiting = await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING'`);
  const rs = await Promise.all([1, 2, 3].map(() => hostPost(room, "queue/clear")));
  t.ok(rs.every((x) => x.status === 200), `parallel clears all 200 (${rs.map((x) => x.status)})`);
  t.eq(rs.reduce((n, x) => n + (x.json?.data?.cleared ?? 0), 0), waiting, `counts add up to the ${waiting} songs that were waiting`);
  t.eq(await count(sql`SELECT count(*)::int AS n FROM reservations WHERE room_id = ${room.id} AND status = 'PENDING'`), 0, "nothing waits");
});

// =====================================================================
// AS  snapshot additions (R3): activeSongs, connected participants
// =====================================================================
sc("AS1", "host snapshot: activeSongs = PENDING+CALLED+PLAYING+NEEDS_REPLACEMENT per person; guests do not get it", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const bob = await mkGuest(room, "Bob");
  for (const s of ["PENDING", "CALLED", "PLAYING", "NEEDS_REPLACEMENT", "COMPLETED", "CANCELLED", "SKIPPED", "FAILED"]) await seedRow(room, gus.pid, "AS1" + s.slice(0, 3), s);
  const h = await hostSnap(room);
  const by = Object.fromEntries(h.participants.map((p: Json) => [p.name, p.activeSongs]));
  t.eq([by.Gus, by.Bob, by["Host Ana"]], [4, 0, 0], `activeSongs Gus 4, Bob 0, host 0 (got ${JSON.stringify(by)})`);
  for (const [who, jar] of [["guest", gus.jar], ["other guest", bob.jar]] as const) {
    const g = (await snap(room, jar)).json.data;
    t.ok(g.participants.every((p: Json) => !("activeSongs" in p)), `${who}: no activeSongs in the participants list (host snapshot only)`);
  }
});

sc("AS2", "participants list: approved incl. Away, pending visible to host only, removed/rejected gone; presence counts connected only", async (t) => {
  const room = await approvalRoom();
  const a = await mkGuest(room, "Away1");
  const b = await mkGuest(room, "Here1");
  const p = await mkGuest(room, "Pend1");
  await approveOk(t, room, a.pid);
  await approveOk(t, room, b.pid);
  const r = await mkGuest(room, "Rej1");
  await hostPost(room, `participants/${r.pid}/reject`);
  const h = (await hostSnap(room)).participants as Json[];
  t.eq(h.map((x) => x.name).sort(), ["Away1", "Here1", "Host Ana", "Pend1"], "host list: approved (Away included) + pending, no rejected");
  t.eq(h.find((x) => x.name === "Away1")?.connected, false, "Away1 listed as not connected");
  const g = (await snap(room, b.jar)).json.data.participants as Json[];
  t.ok(!g.some((x) => x.name === "Pend1" || x.name === "Rej1"), "guest never sees pending or rejected people");
  const sse = await openSse("AS2", `/api/rooms/${room.id}/events`, b.jar);
  await sleep(1500);
  const h2 = await hostSnap(room);
  t.eq(h2.presence, 1, "presence counts the one open stream only");
  t.eq(h2.participants.filter((x: Json) => x.approval === "APPROVED").length, 3, "approved list still includes the Away guest (R3)");
  sse.close();
  void p;
});


// =====================================================================
// RM  removal reasons, reject while locked, rate limit, key reuse across routes
// =====================================================================
sc("RM1", "removal reasons on the 403 REMOVED envelope: removed, replaced (R1 regression)", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Gus");
  t.status(await hostPost(room, `participants/${g.pid}/remove`), 200, "remove");
  const s = await snap(room, g.jar);
  t.eq([s.status, code(s), s.json?.error?.details?.reason], [403, "REMOVED", "removed"], "removed guest: reason removed");
  const a = await liveStage(room);
  await liveStage(room);
  const r = await stageSnap(room, a);
  t.eq([r.status, code(r), r.json?.error?.details?.reason], [403, "REMOVED", "replaced"], "replaced stage: reason replaced");
});

sc("RJ6", "reject keeps working while the room is LOCKED and after guestApproval is switched off", async (t) => {
  const room = await approvalRoom();
  const a = await mkGuest(room, "A");
  const b = await mkGuest(room, "B");
  t.status(await hostPost(room, "lock"), 200, "lock");
  t.status(await hostPost(room, `participants/${a.pid}/reject`), 200, "reject while locked");
  t.status(await hostPost(room, "settings", { guestApproval: false }), 200, "approval off");
  t.eq((await pidState(b.pid)).approval, "PENDING", "B still pending");
  t.status(await hostPost(room, `participants/${b.pid}/reject`), 200, "reject a guest who was pending before approval was switched off");
  t.eq((await pidState(b.pid)).approval, "REJECTED", "REJECTED");
  t.eq((await hostSnap(room)).room.status, "LOCKED", "room still LOCKED");
});

sc("RL1", "rate limit: 130 host settings changes in a minute hit 429 RATE_LIMITED, never 5xx, and refusals change nothing", async (t) => {
  const room = await mkRoom();
  const rs: Res[] = [];
  for (let i = 0; i < 130; i++) rs.push(await hostPost(room, "settings", { maxPending: (i % 10) + 1 }));
  t.ok(rs.every((x) => x.status < 500), "no 5xx");
  const limited = rs.filter((x) => x.status === 429);
  t.ok(limited.length >= 1, `at least one 429 within 130 changes (api.md: 120 per minute per person; got ${limited.length})`);
  if (limited[0]) t.eq(code(limited[0]), "RATE_LIMITED", "RATE_LIMITED envelope");
  const last = rs.map((x, i) => [x.status, i] as const).filter(([s]) => s === 200).pop();
  t.eq((await hostSettings(room)).maxPending, ((last?.[1] ?? 0) % 10) + 1, "state equals the last accepted change");
});

sc("KX1", "one Idempotency-Key used on two different routes (or by another person) never replays the first answer", async (t) => {
  const room = await mkRoom();
  const gus = await mkGuest(room, "Gus");
  const pairs: [string, unknown, string, unknown][] = [["lock", {}, "close", {}], ["settings", { maxPending: 6 }, "lock", {}], ["unlock", {}, "settings", { maxPending: 7 }], ["queue/clear", {}, "stage/disconnect", {}]];
  for (const [p1, b1, p2, b2] of pairs) {
    const k = key();
    const a = await hostPost(room, p1, b1, { idem: k });
    const b = await hostPost(room, p2, b2, { idem: k });
    if (b.status === 200) t.ok(JSON.stringify(b.json) !== JSON.stringify(a.json), `${p1} then ${p2} with one key: a 200 must be ${p2}'s own answer, not ${p1}'s replay`);
    else t.status(b, 422, `${p1} then ${p2} with one key -> 422`);
    if (p2 === "close" && b.status === 200) break;
  }
  const room2 = await mkRoom();
  const g2 = await mkGuest(room2, "G2");
  const k = key();
  const rsv = await reserve(room2, g2.jar, { videoId: vid("KX1") }, { idem: k });
  t.status(rsv, 201, "guest reserves with key k");
  const c = await hostPost(room2, "close", {}, { idem: k });
  t.ok(c.status !== 201 && !c.json?.data?.id, "host using the guest's key never gets the guest's reservation");
  if (c.status === 200) t.eq((await roomRow(room2.id)).status, "CLOSED", "a 200 close really closed the room");
  else t.eq((await roomRow(room2.id)).status, "OPEN", "a refused close left the room OPEN");
  void gus;
});

// =====================================================================
// LG  request log (R8), only when CONTRACT_SERVER_LOG points at the server's stdout file
// =====================================================================
sc("LG1", "request log: one JSON line per mutation (method, path, status, ms, roomId); none for heartbeat/position/ack or GETs; no tokens, codes or bodies", async (t) => {
  const file = process.env.CONTRACT_SERVER_LOG;
  if (!file) {
    console.log("       (skipped: CONTRACT_SERVER_LOG not set)");
    return;
  }
  await sleep(500);
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n").filter((l) => l.startsWith("{"));
  const reqs = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((j) => j && j.message === "request");
  t.ok(reqs.length > 50, `request lines exist (got ${reqs.length})`);
  t.ok(reqs.every((r) => typeof r.method === "string" && typeof r.path === "string" && typeof r.status === "number" && typeof r.ms === "number"), "every line has method, path, status, ms");
  t.ok(reqs.every((r) => r.method !== "GET"), "no GET lines");
  t.ok(!reqs.some((r) => /\/stage\/(heartbeat|position|ack)$/.test(r.path)), "no heartbeat/position/ack lines");
  const roomLines = reqs.filter((r) => /^\/api\/rooms\/[0-9a-f-]{36}\//.test(r.path));
  t.ok(roomLines.length > 20 && roomLines.every((r) => UUID.test(r.roomId ?? "")), "room routes carry roomId");
  t.ok(reqs.some((r) => r.status === 403) && reqs.some((r) => r.status === 404) && reqs.some((r) => r.status === 200), "refusals are logged with their status too");
  t.ok(reqs.some((r) => /\/reject$/.test(r.path)) && reqs.some((r) => /\/close$/.test(r.path)), "the new routes are logged");
  t.ok(reqs.every((r) => !("body" in r) && !("cookie" in r) && !("headers" in r) && !("idempotencyKey" in r)), "no body/cookie/header fields");
  const leaked = [...SECRETS].filter((s) => s && s.length >= 8 && text.includes(s));
  t.eq(leaked.length, 0, `no session token or recovery code anywhere in the server log (${SECRETS.size} checked)`);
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

async function warmUp() {
  const rid = crypto.randomUUID();
  const base = `/api/rooms/${rid}`;
  const posts = ["settings", "lock", "unlock", "close", "stage/disconnect", "queue/clear", "stage/pairing", "stage/start", "stage/heartbeat", "stage/report", "join", "reservations", "invite/regenerate", `participants/${rid}/reject`, `participants/${rid}/approve`, `participants/${rid}/remove`, "recover"];
  await Promise.allSettled([...posts.map((p) => post(`${base}/${p}`, { body: {} })), post("/api/stage/pair", { body: { code: "000000" } }), post("/api/rooms", { body: { hostName: "warm" } }), get(base), get(`${base}/stage/snapshot`), get(`${base}/events`), get(`/p/${rid}`)]);
  errorLog.length = 0;
  serverErrors.length = 0;
}
// ---------- runner ----------
async function main() {
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : undefined;
  try {
    await sql`SELECT 1 FROM rooms LIMIT 1`;
  } catch (e) {
    console.error(`Setup: ${DB_URL} has no migrated schema; start the dev server against it first (docs/contracts/slice-4-host.md). ${(e as Error).message}`);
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
      console.log(`       repro: timeout 120 node scripts/contract/host.ts --only ${s.id}`);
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
