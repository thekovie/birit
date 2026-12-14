// Golden contract for slice 5 (seed catalog, /admin moderation). Expectations and run steps: docs/contracts/slice-5-admin.md.
// Exit 0 all pass, 1 any fail, 2 setup problem; a `timeout` exit of 124 is a FAIL.
import postgres from "postgres";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.env.CONTRACT_BASE_URL ?? "http://localhost:3150";
const DB_URL = process.env.CONTRACT_DATABASE_URL ?? "postgres://birit@localhost:5434/birit_admin_contract";
const ADMIN_TOKEN = process.env.CONTRACT_ADMIN_TOKEN ?? "";
const ORIGIN = new URL(BASE).origin;
const NO_ADMIN = process.argv.includes("--no-admin");
const REQUEST_DEADLINE_MS = 15_000;
const SCENARIO_DEADLINE_MS = 90_000;
const RUN = Math.random().toString(36).slice(2, 7);
const TAG = `ZZAC${RUN}`;
const SESSION_COOKIE = "birit_admin";
const ZERO_UUID = "00000000-0000-4000-8000-000000000000";

if (!/_contract$/.test(new URL(DB_URL).pathname.slice(1))) {
  console.error("Refusing to run: the contract database name must end in _contract.");
  process.exit(2);
}
if (!NO_ADMIN && ADMIN_TOKEN.length < 32) {
  console.error("Setup: set CONTRACT_ADMIN_TOKEN to the 32+ character ADMIN_TOKEN the server runs with.");
  process.exit(2);
}
const sql = postgres(DB_URL, { max: 4, onnotice: () => {} });

// ---------- http client ----------
type Json = any;
interface Res {
  status: number;
  json: Json;
  text: string;
  headers: Headers;
  setCookies: string[];
}
let currentScenario = "setup";
const inflight = new Set<string>();
let reqSeq = 0;
const errorLog: { where: string; status: number; text: string }[] = [];
const serverErrors: string[] = [];
const secrets = new Set<string>();
const rnd = () => Math.floor(Math.random() * 250) + 1;
const newIp = () => `10.${rnd()}.${rnd()}.${rnd()}`;
const key = () => `k${crypto.randomUUID().replace(/-/g, "")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Jar {
  cookies = new Map<string, string>();
  header(): string | undefined {
    return this.cookies.size ? [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") : undefined;
  }
  absorb(setCookies: string[]) {
    for (const sc of setCookies) {
      const pair = sc.split(";")[0];
      const i = pair.indexOf("=");
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (value === "" || /max-age=0/i.test(sc)) this.cookies.delete(name);
      else {
        this.cookies.set(name, value);
        secrets.add(value);
      }
    }
  }
  clone(): Jar {
    const j = new Jar();
    j.cookies = new Map(this.cookies);
    return j;
  }
}
const jarWith = (name: string, value: string) => {
  const j = new Jar();
  j.cookies.set(name, value);
  return j;
};

interface Opts {
  jar?: Jar;
  body?: unknown;
  rawBody?: string;
  origin?: string | null; // null = send none; default = the app origin on non-GET
  idem?: string; // admin routes take no key; room routes pass key()
  ip?: string;
}
async function api(method: string, path: string, o: Opts = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  const isWrite = method !== "GET";
  const origin = o.origin === undefined ? (isWrite ? ORIGIN : null) : o.origin;
  if (origin) headers["Origin"] = origin;
  if (o.idem) headers["Idempotency-Key"] = o.idem;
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
  } catch (e) {
    throw new Error(`[${currentScenario}] ${method} ${path} did not answer within ${REQUEST_DEADLINE_MS / 1000}s (${(e as Error).message})`);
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
const del = (path: string, o?: Opts) => api("DELETE", path, o);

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
  mode: "admin" | "na";
  run: (t: T) => Promise<void>;
}
const scenarios: Scenario[] = [];
const sc = (id: string, title: string, run: (t: T) => Promise<void>) => scenarios.push({ id, title, mode: "admin", run });
const na = (id: string, title: string, run: (t: T) => Promise<void>) => scenarios.push({ id, title, mode: "na", run });

// ---------- fixtures ----------
const one = async (q: Promise<Json[]>) => (await q)[0];
const count = async (q: Promise<Json[]>) => (await one(q)).n as number;
const code = (r: Res) => r.json?.error?.code;
const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const vids: string[] = [];
const vid = (label: string) => {
  let id: string;
  do {
    id = `ZZAC${label.slice(0, 3)}`;
    while (id.length < 11) id += ALNUM[Math.floor(Math.random() * ALNUM.length)];
  } while (vids.includes(id));
  vids.push(id);
  return id;
};
const createdRooms: string[] = [];
const createdHashes = new Set<string>();

// The server allows 50 sign-in attempts a minute for everyone, so the suite spaces its own; only RL2 exhausts it.
const attempts: number[] = [];
async function budget(n = 1) {
  for (;;) {
    const now = Date.now();
    while (attempts.length && now - attempts[0] > 62_000) attempts.shift();
    if (attempts.length + n <= 38) break;
    await sleep(Math.max(500, attempts[0] + 62_000 - now));
  }
  for (let i = 0; i < n; i++) attempts.push(Date.now());
}
async function signinPost(body: unknown, o: Opts = {}, reserved = false): Promise<Res> {
  if (!reserved) await budget();
  return post("/api/admin/session", { body, ...o });
}
const sessionHashes = async () => new Set((await sql`SELECT hash FROM admin_sessions`).map((r) => r.hash as string));
/** A signed-in browser from a fresh address, plus the stored hash of its session. */
async function signIn(): Promise<{ jar: Jar; hash: string; res: Res }> {
  const before = await sessionHashes();
  const jar = new Jar();
  const res = await signinPost({ token: ADMIN_TOKEN }, { jar });
  if (res.status !== 200) throw new Error(`fixture: sign-in failed ${res.status} ${res.text}`);
  const fresh = [...(await sessionHashes())].filter((h) => !before.has(h));
  if (fresh.length !== 1) throw new Error(`fixture: expected one new admin_sessions row, got ${fresh.length}`);
  createdHashes.add(fresh[0]);
  return { jar, hash: fresh[0], res };
}
let shared: Jar | undefined;
async function admin(): Promise<Jar> {
  if (shared && (await post(`/api/admin/versions/${ZERO_UUID}/restore`, { jar: shared })).status !== 401) return shared;
  shared = (await signIn()).jar;
  return shared;
}

interface Contribution {
  id: string;
  videoId: string;
}
async function mkContribution(label: string, o: { title?: string; artist?: string; version?: string; status?: string; createdAt?: string } = {}): Promise<Contribution> {
  const videoId = vid(label);
  const status = o.status ?? "PENDING";
  const row = await one(sql`INSERT INTO catalog_contributions (video_id, suggested_title, suggested_artist, suggested_version, status, reviewed_at, created_at)
    VALUES (${videoId}, ${o.title ?? null}, ${o.artist ?? null}, ${o.version ?? null}, ${status}, ${status === "PENDING" ? null : new Date()}, ${o.createdAt ? new Date(o.createdAt) : new Date()}) RETURNING id`);
  return { id: row.id as string, videoId };
}
let songSeq = 0;
const songName = (label: string) => `${TAG} ${label} ${++songSeq}`;
async function mkSong(label: string, artist = "Fixture Band"): Promise<{ id: string; title: string; artist: string }> {
  const title = songName(label);
  const row = await one(sql`INSERT INTO songs (title, artist, categories) VALUES (${title}, ${artist}, '{}') RETURNING id`);
  return { id: row.id as string, title, artist };
}
async function mkVersion(songId: string | null, label: string, o: { status?: string; isDefault?: boolean; source?: string; failureCount?: number; rooms?: string[] } = {}): Promise<{ id: string; videoId: string }> {
  const videoId = vid(label);
  const row = await one(sql`INSERT INTO karaoke_versions (song_id, video_id, label, channel, is_default, status, source, failure_count, last_failure_rooms)
    VALUES (${songId}, ${videoId}, ${label}, 'Fixture Channel', ${o.isDefault ?? false}, ${o.status ?? "PUBLISHED"}, ${o.source ?? "community"}, ${o.failureCount ?? 0}, ${sql.json(o.rooms ?? [])}) RETURNING id`);
  return { id: row.id as string, videoId };
}
const contribRow = (id: string) => one(sql`SELECT status, reviewed_at, video_id, suggested_title, suggested_artist, suggested_version FROM catalog_contributions WHERE id = ${id}`);
const versionRow = (id: string) => one(sql`SELECT id, song_id, video_id, label, channel, is_default, status, source, failure_count, last_failure_rooms FROM karaoke_versions WHERE id = ${id}`);
const versionByVideo = (videoId: string) => one(sql`SELECT id, song_id, video_id, label, is_default, status, source FROM karaoke_versions WHERE video_id = ${videoId}`);
const versionsOfSong = (songId: string) => sql`SELECT id, video_id, label, is_default, status, source FROM karaoke_versions WHERE song_id = ${songId} ORDER BY label`;
const songsLike = (title: string, artist: string) => sql`SELECT id, title, artist, categories, popular_rank FROM songs WHERE lower(title) = lower(${title}) AND lower(artist) = lower(${artist})`;
const songTotal = () => count(sql`SELECT count(*)::int AS n FROM songs`);
const versionTotal = () => count(sql`SELECT count(*)::int AS n FROM karaoke_versions`);
const contribTotal = () => count(sql`SELECT count(*)::int AS n FROM catalog_contributions`);
const sessionTotal = () => count(sql`SELECT count(*)::int AS n FROM admin_sessions`);
/** What a refused moderation call must leave alone. */
const fp = async (c?: Contribution, versionId?: string) => JSON.stringify({ songs: await songTotal(), versions: await versionTotal(), contribs: await contribTotal(), c: c ? await contribRow(c.id) : null, v: versionId ? await versionRow(versionId) : null });

/** A guest in a room of its own: the songbook is read through that guest, as in the app. */
interface Viewer {
  roomId: string;
  jar: Jar;
  host: Jar;
  hostName: string;
  guestName: string;
  code: string;
  roomName: string;
  pid: string;
}
async function mkViewer(): Promise<Viewer> {
  const host = new Jar();
  const hostName = `${TAG}Host${rnd()}`;
  const r = await post("/api/rooms", { jar: host, body: { hostName }, idem: key() });
  if (r.status !== 201) throw new Error(`fixture: create room ${r.status} ${r.text}`);
  const roomId = r.json.data.id as string;
  createdRooms.push(roomId);
  const hs = await get(`/api/rooms/${roomId}`, { jar: host });
  const jar = new Jar();
  const guestName = `${TAG}Guest${rnd()}`;
  const j = await post(`/api/rooms/${roomId}/join`, { jar, body: { code: hs.json.data.room.code, name: guestName }, idem: key() });
  if (j.status !== 201) throw new Error(`fixture: join ${j.status} ${j.text}`);
  const gs = await get(`/api/rooms/${roomId}`, { jar });
  return { roomId, jar, host, hostName, guestName, code: hs.json.data.room.code, roomName: hs.json.data.room.name ?? "", pid: gs.json.data.me.participantId };
}
async function search(v: Viewer, params: Record<string, string>): Promise<Json[]> {
  const qs = new URLSearchParams(params).toString();
  for (let i = 0; i < 4; i++) {
    const r = await get(`/api/rooms/${v.roomId}/songbook${qs ? `?${qs}` : ""}`, { jar: v.jar });
    if (r.status === 429) {
      await sleep(4000);
      continue;
    }
    if (r.status !== 200) throw new Error(`fixture: songbook ${r.status} ${r.text.slice(0, 100)}`);
    return r.json.data.songs as Json[];
  }
  throw new Error("fixture: songbook stayed rate limited");
}
const reserveWithContribute = (v: Viewer, videoId: string, contribute: Record<string, unknown>) => post(`/api/rooms/${v.roomId}/reservations`, { jar: v.jar, body: { videoId, contribute }, idem: key() });

const approvePath = (id: string) => `/api/admin/contributions/${id}/approve`;
const rejectPath = (id: string) => `/api/admin/contributions/${id}/reject`;
const restorePath = (id: string) => `/api/admin/versions/${id}/restore`;
const approve = (jar: Jar | undefined, id: string, body: unknown, o: Opts = {}) => post(approvePath(id), { jar, body, ...o });
const reject = (jar: Jar | undefined, id: string, o: Opts = {}) => post(rejectPath(id), { jar, body: {}, ...o });
const restore = (jar: Jar | undefined, id: string, o: Opts = {}) => post(restorePath(id), { jar, body: {}, ...o });
const adminCookie = (r: Res) => r.setCookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
const hasVideo = (songs: Json[], videoId: string) => songs.some((s) => (s.versions as Json[]).some((v) => v.videoId === videoId));
const plain = (html: string) => html.replace(/<[^>]+>/g, " ");
const BAD_ORIGINS = (): (string | null)[] => [null, "http://evil.example", "null", `${ORIGIN}.evil.example`, `http://localhost:${Number(new URL(BASE).port) + 7}`];

// =====================================================================================================
// Scenarios (server with ADMIN_TOKEN)
// =====================================================================================================

sc("SI1", "good token: 200, cookie birit_admin HttpOnly + SameSite + ~8h, session stored hashed, token never echoed", async (t) => {
  const before = await sessionTotal();
  const hashesBefore = await sessionHashes();
  const jar = new Jar();
  const r = await signinPost({ token: ADMIN_TOKEN }, { jar });
  t.status(r, 200, "sign in");
  t.eq(r.json, { data: { signedIn: true } }, "body (api.md lead)");
  const c = adminCookie(r);
  t.ok(!!c, "Set-Cookie birit_admin present");
  t.ok(/;\s*HttpOnly/i.test(c ?? ""), "HttpOnly");
  t.ok(/;\s*SameSite=(lax|strict)/i.test(c ?? ""), "SameSite=Lax or Strict");
  t.ok(/;\s*Path=\//i.test(c ?? ""), "Path=/");
  const maxAge = Number(/;\s*Max-Age=(\d+)/i.exec(c ?? "")?.[1] ?? NaN);
  t.ok(maxAge >= 8 * 3600 - 120 && maxAge <= 8 * 3600, `Max-Age about 8 h (28800), got ${maxAge}`);
  t.eq(/;\s*Secure/i.test(c ?? ""), new URL(BASE).protocol === "https:", "Secure iff the app address is https (plan Approach 6: credentialCookieOptions(APP_URL))");
  const value = jar.cookies.get(SESSION_COOKIE) ?? "";
  t.ok(value.length >= 32, `session token >= 32 chars (${value.length})`);
  t.ok(value !== ADMIN_TOKEN && !r.text.includes(ADMIN_TOKEN) && !(c ?? "").includes(ADMIN_TOKEN), "the ADMIN_TOKEN itself is never in the response or cookie");
  t.eq(await sessionTotal(), before + 1, "one admin_sessions row");
  const fresh = [...(await sessionHashes())].filter((h) => !hashesBefore.has(h));
  fresh.forEach((h) => createdHashes.add(h));
  t.ok(fresh.length === 1 && fresh[0] !== value, "stored value is a hash, not the cookie token");
  const row = await one(sql`SELECT expires_at, now() AS now FROM admin_sessions WHERE hash = ${fresh[0] ?? ""}`);
  const hours = (new Date(row?.expires_at).getTime() - new Date(row?.now).getTime()) / 3_600_000;
  t.ok(hours > 7.9 && hours <= 8.01, `expires_at about now + 8 h, got ${hours.toFixed(3)} h`);
  t.status(await restore(jar, ZERO_UUID), 404, "the cookie authenticates a route (unknown id = 404, not 401)");
});

sc("SI2", "wrong tokens: 401 BAD_TOKEN, no cookie, no session row", async (t) => {
  const before = await sessionTotal();
  const flip = ADMIN_TOKEN.slice(0, -1) + (ADMIN_TOKEN.endsWith("a") ? "b" : "a");
  const wrongs: [string, string][] = [
    ["empty string", ""],
    ["one char flipped", flip],
    ["one char short", ADMIN_TOKEN.slice(0, -1)],
    ["31-char prefix", ADMIN_TOKEN.slice(0, 31)],
    ["token + x", ADMIN_TOKEN + "x"],
    ["upper-cased", ADMIN_TOKEN.toUpperCase() === ADMIN_TOKEN ? ADMIN_TOKEN.toLowerCase() + "!" : ADMIN_TOKEN.toUpperCase()],
    ["32 spaces", " ".repeat(32)],
    ["random 64", "f".repeat(64)],
  ];
  for (const [name, token] of wrongs) {
    const jar = new Jar();
    const r = await signinPost({ token }, { jar });
    t.status(r, 401, name);
    t.eq(code(r), "BAD_TOKEN", `${name}: code (plan Approach 6)`);
    t.envelope(r, name);
    t.ok(!adminCookie(r) && jar.cookies.size === 0, `${name}: no cookie`);
  }
  const big = await signinPost({ token: "a".repeat(10_000) });
  t.status(big, [400, 401, 413, 422], "10 kB token");
  t.eq(await sessionTotal(), before, "no admin_sessions row was added by any wrong token");
});

sc("SI3", "malformed sign-in input: 4xx envelope, never 5xx, no cookie, no row", async (t) => {
  const before = await sessionTotal();
  const cases: [string, Opts][] = [
    ["no body", {}],
    ["{}", { body: {} }],
    ["token null", { body: { token: null } }],
    ["token number", { body: { token: 123456 } }],
    ["token array", { body: { token: [ADMIN_TOKEN] } }],
    ["token object", { body: { token: { v: ADMIN_TOKEN } } }],
    ["token boolean", { body: { token: true } }],
    ["wrong field name", { body: { password: ADMIN_TOKEN } }],
    ["malformed JSON", { rawBody: "{not json" }],
    ["JSON array", { rawBody: "[]" }],
    ["JSON string", { rawBody: JSON.stringify(ADMIN_TOKEN) }],
    ["empty raw body", { rawBody: "" }],
    ["200 kB body", { rawBody: JSON.stringify({ token: "x".repeat(200_000) }) }],
  ];
  for (const [name, o] of cases) {
    await budget();
    const r = await post("/api/admin/session", { ...o });
    t.status(r, [400, 401, 413, 415, 422], name);
    t.envelope(r, name);
    t.ok(!adminCookie(r), `${name}: no cookie`);
  }
  t.eq(await sessionTotal(), before, "no row added");
});

sc("SI4", "sign-in and sign-out are same-origin only: foreign / missing / null / lookalike Origin -> 403 FORBIDDEN_ORIGIN", async (t) => {
  const before = await sessionTotal();
  for (const origin of BAD_ORIGINS()) {
    const jar = new Jar();
    const r = await signinPost({ token: ADMIN_TOKEN }, { jar, origin });
    t.status(r, 403, `sign in, origin ${origin}`);
    t.eq(code(r), "FORBIDDEN_ORIGIN", `origin ${origin}: code (plan Approach 6)`);
    t.ok(!adminCookie(r), `origin ${origin}: no cookie`);
  }
  t.eq(await sessionTotal(), before, "no session created by the refused sign-ins");
  const jar = (await signIn()).jar;
  const mid = await sessionTotal();
  for (const origin of BAD_ORIGINS()) t.status(await del("/api/admin/session", { jar, origin }), 403, `DELETE origin ${origin}`);
  t.eq(await sessionTotal(), mid, "cross-origin DELETE did not end the session");
  t.status(await restore(jar, ZERO_UUID), 404, "session still valid after the refused DELETEs");
});

sc("SI5", "sign out: DELETE removes the row and cookie; the old cookie is dead; another session lives on", async (t) => {
  const a = await signIn();
  const b = await signIn();
  const oldValue = a.jar.cookies.get(SESSION_COOKIE)!;
  const c = await mkContribution("so1", { title: "X", artist: "Y" });
  const before = await sessionTotal();
  const r = await del("/api/admin/session", { jar: a.jar });
  t.status(r, 200, "sign out");
  const clear = adminCookie(r);
  t.ok(!!clear && (/Max-Age=0/i.test(clear) || /Expires=Thu, 01 Jan 1970/i.test(clear) || /^birit_admin=;/.test(clear)), `cookie cleared: ${clear}`);
  t.eq(await sessionTotal(), before - 1, "one row deleted");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM admin_sessions WHERE hash = ${a.hash}`), 0, "that session's row is gone");
  const replay = jarWith(SESSION_COOKIE, oldValue);
  t.status(await approve(replay, c.id, { title: "X", artist: "Y" }), 401, "old cookie on approve");
  t.status(await reject(replay, c.id), 401, "old cookie on reject");
  t.status(await restore(replay, ZERO_UUID), 401, "old cookie on restore");
  t.eq((await contribRow(c.id)).status, "PENDING", "the contribution stayed PENDING");
  t.status(await restore(b.jar, ZERO_UUID), 404, "the other session still works");
  t.status(await del("/api/admin/session", { jar: new Jar() }), [200, 401], "sign out without a session: 200 or 401, never 5xx");
  t.status(await del("/api/admin/session", { jar: replay }), [200, 401], "sign out twice: 200 or 401");
});

sc("SI6", "expired / forged / planted cookies are 401 on every route and change nothing", async (t) => {
  const s = await signIn();
  const value = s.jar.cookies.get(SESSION_COOKIE)!;
  const c = await mkContribution("ex1", { title: "A", artist: "B" });
  const song = await mkSong("exp");
  const dead = await mkVersion(song.id, "exdead", { status: "UNAVAILABLE", failureCount: 2, rooms: ["r1", "r2"] });
  await sql`UPDATE admin_sessions SET expires_at = now() - interval '1 minute' WHERE hash = ${s.hash}`;
  const forged: [string, Jar][] = [
    ["expired session", s.jar],
    ["random hex", jarWith(SESSION_COOKIE, "ab".repeat(32))],
    ["the stored hash as cookie", jarWith(SESSION_COOKIE, s.hash)],
    ["the ADMIN_TOKEN as cookie", jarWith(SESSION_COOKIE, ADMIN_TOKEN)],
    ["empty cookie", jarWith(SESSION_COOKIE, "")],
    ["cookie value with junk", jarWith(SESSION_COOKIE, "x' OR '1'='1")],
    ["valid value under another name", jarWith("birit_admn", value)],
    ["no cookie", new Jar()],
  ];
  const before = await fp(c, dead.id);
  for (const [name, jar] of forged) {
    const calls: [string, Res][] = [
      ["approve", await approve(jar, c.id, { title: "A", artist: "B" })],
      ["reject", await reject(jar, c.id)],
      ["restore", await restore(jar, dead.id)],
    ];
    for (const [route, r] of calls) {
      t.status(r, 401, `${name}: ${route}`);
      t.envelope(r, `${name}: ${route}`);
      if (route === "approve") t.eq(code(r), "UNAUTHORIZED", `${name}: code (api.md lead)`);
    }
  }
  t.eq(await fp(c, dead.id), before, "no refused call changed anything");
  t.status(await approve(new Jar(), ZERO_UUID, { title: "A", artist: "B" }), 401, "unauthenticated call for an unknown id is 401 (auth before lookup, no enumeration)");
  t.status(await approve(new Jar(), "not-a-uuid", { title: "A", artist: "B" }), 401, "unauthenticated call for a malformed id is 401");
});

sc("SI7", "sign-in removes expired session rows (plan Approach 6)", async (t) => {
  const stale = `expired-fixture-${RUN}${"0".repeat(20)}`;
  await sql`INSERT INTO admin_sessions (hash, expires_at) VALUES (${stale}, now() - interval '2 hours')`;
  createdHashes.add(stale);
  await signIn();
  t.eq(await count(sql`SELECT count(*)::int AS n FROM admin_sessions WHERE hash = ${stale}`), 0, "the expired row was deleted on sign-in");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM admin_sessions WHERE expires_at < now()`), 0, "no expired rows remain");
});

sc("RL1", "sign-in rate limit: the 6th attempt from one address in a minute is 429; other addresses still sign in", async (t) => {
  const ip = newIp();
  const codes: number[] = [];
  let last: Res | undefined;
  await budget(8); // all attempts must land inside one minute, so no budget wait may split them
  for (let i = 0; i < 6; i++) {
    last = await signinPost({ token: "w".repeat(40) }, { ip }, true);
    codes.push(last.status);
  }
  t.eq(codes.slice(0, 5), [401, 401, 401, 401, 401], "attempts 1-5 are plain 401");
  t.eq(codes[5], 429, "attempt 6 is 429");
  t.envelope(last!, "429 envelope");
  t.eq(code(last!), "RATE_LIMITED", "code RATE_LIMITED (api.md lead)");
  t.eq(last!.json?.error?.message, "Too many tries. Wait a minute and try again.", "copy (plan Approach 9)");
  const good = await signinPost({ token: ADMIN_TOKEN }, { ip }, true);
  t.eq(good.status, 429, "the limited address is refused even with the right token");
  t.ok(!adminCookie(good), "no cookie when limited");
  t.ok(!!(await signIn()).hash, "a different address still signs in");
});

sc("AC1", "moderation routes: Origin check (none / foreign / null / lookalike / other port) -> 403, nothing changes", async (t) => {
  const jar = await admin();
  const c = await mkContribution("ac1", { title: "T", artist: "A" });
  const song = await mkSong("ac1");
  const dead = await mkVersion(song.id, "ac1d", { status: "UNAVAILABLE", failureCount: 3, rooms: ["a", "b", "c"] });
  const before = await fp(c, dead.id);
  for (const origin of BAD_ORIGINS()) {
    t.status(await approve(jar, c.id, { title: "T", artist: "A" }, { origin }), 403, `approve origin ${origin}`);
    t.status(await reject(jar, c.id, { origin }), 403, `reject origin ${origin}`);
    t.status(await restore(jar, dead.id, { origin }), 403, `restore origin ${origin}`);
  }
  const r = await approve(jar, c.id, { title: "T", artist: "A" }, { origin: "http://evil.example" });
  t.eq(code(r), "FORBIDDEN_ORIGIN", "code FORBIDDEN_ORIGIN (plan Approach 6)");
  t.eq(await fp(c, dead.id), before, "nothing changed");
});

sc("AC2", "a room host or guest cookie is not an admin session", async (t) => {
  const v = await mkViewer();
  const c = await mkContribution("ac2", { title: "T", artist: "A" });
  const before = await fp(c);
  for (const [name, jar] of [["host", v.host], ["guest", v.jar]] as [string, Jar][]) {
    t.status(await approve(jar, c.id, { title: "T", artist: "A" }), 401, `${name}: approve`);
    t.status(await reject(jar, c.id), 401, `${name}: reject`);
    t.status(await restore(jar, ZERO_UUID), 401, `${name}: restore`);
  }
  const planted = jarWith(SESSION_COOKIE, [...v.host.cookies.values()][0] ?? "x");
  t.status(await reject(planted, c.id), 401, "host token under the admin cookie name");
  t.eq(await fp(c), before, "nothing changed");
});

sc("AP1", "approve a new song: song + PUBLISHED community default version; visible in the guest's songbook search, not in chips", async (t) => {
  const jar = await admin();
  const v = await mkViewer();
  const title = songName("Brand New");
  const artist = `${TAG} Artist`;
  const c = await mkContribution("ap1", { title: "ignored hint", artist: "ignored", version: "hint label" });
  t.ok(!hasVideo(await search(v, { q: title }), c.videoId), "before approval: not found");
  const songsBefore = await songTotal();
  const r = await approve(jar, c.id, { title, artist, label: "Karaoke (test)", videoId: "BODYVIDEO01", songId: ZERO_UUID });
  t.status(r, 200, "approve");
  t.eq(r.json, { data: { created: true } }, "body (api.md lead)");
  t.eq(await songTotal(), songsBefore + 1, "one song added");
  const songs = await songsLike(title, artist);
  t.eq(songs.length, 1, "song exists");
  t.eq([songs[0]?.title, songs[0]?.artist], [title, artist], "stored with the title and artist the admin typed");
  t.eq(songs[0]?.categories, [], "categories empty (plan Approach 7)");
  t.eq(songs[0]?.popular_rank, null, "no popular rank");
  const ver = await versionByVideo(c.videoId);
  t.ok(!!ver, "a version for the contribution's video id");
  t.eq([ver?.status, ver?.source, ver?.is_default, ver?.label, ver?.song_id], ["PUBLISHED", "community", true, "Karaoke (test)", songs[0]?.id], "PUBLISHED community default on the new song with the typed label");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM karaoke_versions WHERE video_id = 'BODYVIDEO01'`), 0, "video id from the body is ignored (plan Approach 7)");
  const row = await contribRow(c.id);
  t.eq(row.status, "APPROVED", "contribution APPROVED");
  t.ok(row.reviewed_at !== null, "reviewed_at set");
  const found = await search(v, { q: title });
  const hit = found.find((s) => (s.versions as Json[]).some((x) => x.videoId === c.videoId));
  const hv = (hit?.versions as Json[] | undefined)?.find((x) => x.videoId === c.videoId);
  t.ok(!!hit, "guest search by title finds the song with the new version");
  t.eq([hit?.title, hit?.artist, hv?.label, hv?.isDefault], [title, artist, "Karaoke (test)", true], "songbook shows title, artist, label, default");
  t.ok(hasVideo(await search(v, { q: artist }), c.videoId), "search by artist finds it too");
  for (const cat of ["Popular", "OPM", "English", "Birit", "Duets", "Tito & Tita", "Christmas"]) t.ok(!hasVideo(await search(v, { category: cat }), c.videoId), `not in chip ${cat} (search only)`);
});

sc("AP2", "approve input: title and artist required (blank / whitespace / wrong type); label blank -> Karaoke", async (t) => {
  const jar = await admin();
  const c = await mkContribution("ap2", { title: "Hint T", artist: "Hint A" });
  const before = await fp(c);
  const bad: [string, unknown][] = [
    ["no body keys", {}],
    ["title missing", { artist: "A" }],
    ["artist missing", { title: "T" }],
    ["title empty", { title: "", artist: "A" }],
    ["artist empty", { title: "T", artist: "" }],
    ["title whitespace", { title: "   ", artist: "A" }],
    ["artist whitespace", { title: "T", artist: " \t\n " }],
    ["title number", { title: 5, artist: "A" }],
    ["artist array", { title: "T", artist: ["A"] }],
    ["title null", { title: null, artist: "A" }],
    ["title object", { title: { a: 1 }, artist: "A" }],
    ["suggestion hints are not a fallback", { label: "only a label" }],
  ];
  for (const [name, body] of bad) {
    const r = await approve(jar, c.id, body);
    t.status(r, [400, 422], name);
    t.envelope(r, name);
    if (name === "title empty" || name === "artist whitespace") t.eq(r.json?.error?.message, "Add a title and an artist.", `${name}: message (api.md lead, plan Approach 7 copy)`);
  }
  t.status(await approve(jar, c.id, undefined, { rawBody: "{oops" }), [400, 422], "malformed JSON");
  t.status(await post(approvePath(c.id), { jar }), [400, 422], "no body at all");
  t.eq(await fp(c), before, "every refusal left songs, versions and the contribution untouched");
  const ok = await approve(jar, c.id, { title: songName("Blank Label"), artist: "Fixture Band", label: "   " });
  t.status(ok, 200, "approve with blank label");
  t.eq((await versionByVideo(c.videoId))?.label, "Karaoke", "blank label becomes Karaoke (plan Approach 7)");
  const c2 = await mkContribution("ap2b");
  t.status(await approve(jar, c2.id, { title: songName("No Label"), artist: "Fixture Band" }), 200, "approve without label");
  t.eq((await versionByVideo(c2.videoId))?.label, "Karaoke", "omitted label becomes Karaoke");
});

sc("AP3", "approve attaches case-insensitively to an existing song (seed or other): no duplicate song, existing default kept", async (t) => {
  const jar = await admin();
  const seed = await one(sql`SELECT s.id, s.title, s.artist, s.categories, s.popular_rank FROM songs s JOIN karaoke_versions v ON v.song_id = s.id AND v.is_default AND v.status = 'PUBLISHED' AND v.source = 'seed' ORDER BY s.popular_rank NULLS LAST, s.title LIMIT 1`);
  if (!seed) throw new Error("fixture: no seeded song with a published default (is CATALOG_IMPORT on?)");
  const defaultBefore = await one(sql`SELECT id FROM karaoke_versions WHERE song_id = ${seed.id} AND is_default`);
  const nBefore = await songTotal();
  const c = await mkContribution("ap3a", { title: "wrong hint", artist: "wrong" });
  const r = await approve(jar, c.id, { title: String(seed.title).toUpperCase(), artist: String(seed.artist).toLowerCase(), label: "Community cut" });
  t.status(r, 200, "approve onto a seed song with other casing");
  t.eq(await songTotal(), nBefore, "no song added");
  t.eq((await songsLike(seed.title, seed.artist)).length, 1, "still exactly one song for that title+artist");
  const ver = await versionByVideo(c.videoId);
  t.eq([ver?.song_id, ver?.status, ver?.source, ver?.is_default], [seed.id, "PUBLISHED", "community", false], "attached to the seed song, PUBLISHED, community, not default");
  t.eq((await one(sql`SELECT id FROM karaoke_versions WHERE song_id = ${seed.id} AND is_default`)).id, defaultBefore.id, "seed default unchanged");
  const after = await one(sql`SELECT title, artist, categories, popular_rank FROM songs WHERE id = ${seed.id}`);
  t.eq([after.title, after.artist, after.categories, after.popular_rank], [seed.title, seed.artist, seed.categories, seed.popular_rank], "seed song's spelling, categories, rank untouched");
  const found = await search(await mkViewer(), { q: seed.title });
  const hit = found.find((s) => s.id === seed.id);
  t.ok(!!hit && (hit.versions as Json[]).some((x) => x.videoId === c.videoId), "songbook shows the new version under the seed song");
  t.eq(found.filter((s) => String(s.title).toLowerCase() === String(seed.title).toLowerCase() && String(s.artist).toLowerCase() === String(seed.artist).toLowerCase()).length, 1, "songbook has no duplicate entry");
  const mine = await mkSong("MiXeD Case");
  const c2 = await mkContribution("ap3b");
  t.status(await approve(jar, c2.id, { title: mine.title.toLowerCase(), artist: mine.artist.toUpperCase(), label: "L" }), 200, "approve with swapped casing on own song");
  t.eq((await songsLike(mine.title, mine.artist)).length, 1, "own song not duplicated");
  t.eq((await versionByVideo(c2.videoId))?.song_id, mine.id, "attached to own song");
});

sc("AP4", "approve when the video is already a version: contribution APPROVED, nothing inserted, created:false", async (t) => {
  const jar = await admin();
  const song = await mkSong("has version");
  const existing = await mkVersion(song.id, "present", { isDefault: true });
  const c = await mkContribution("ap4", { title: "x", artist: "y" });
  await sql`UPDATE catalog_contributions SET video_id = ${existing.videoId} WHERE id = ${c.id}`;
  const newTitle = songName("Would Be New");
  const before = { songs: await songTotal(), versions: await versionTotal() };
  const r = await approve(jar, c.id, { title: newTitle, artist: "Someone Else", label: "dup", makeDefault: true });
  t.status(r, 200, "approve");
  t.eq(r.json, { data: { created: false } }, "created:false (api.md lead)");
  t.eq({ songs: await songTotal(), versions: await versionTotal() }, before, "no song and no version inserted (plan Approach 7: nothing inserted)");
  t.eq((await songsLike(newTitle, "Someone Else")).length, 0, "the typed song was not created");
  const row = await contribRow(c.id);
  t.eq(row.status, "APPROVED", "contribution closed as APPROVED");
  t.ok(row.reviewed_at !== null, "reviewed_at set");
  const ver = await versionRow(existing.id);
  t.eq([ver.song_id, ver.is_default, ver.label, ver.status], [song.id, true, "present", "PUBLISHED"], "existing version untouched");
  t.eq((await versionsOfSong(song.id)).length, 1, "still one version on the song");
});

sc("AP5", "approve non-PENDING / unknown / malformed id: 409 / 404; races produce one winner", async (t) => {
  const jar = await admin();
  const c = await mkContribution("ap5");
  const body = { title: songName("Twice"), artist: "Fixture Band", label: "L" };
  t.status(await approve(jar, c.id, body), 200, "first approve");
  const after1 = await fp(c);
  const again = await approve(jar, c.id, body);
  t.status(again, 409, "second approve");
  t.eq(code(again), "ALREADY_REVIEWED", "code ALREADY_REVIEWED (api.md lead)");
  t.envelope(again, "409 envelope");
  t.status(await approve(jar, c.id, { title: songName("Twice B"), artist: "Fixture Band", label: "L" }), 409, "approve again under another title");
  t.eq(await fp(c), after1, "refused repeats changed nothing (no second song/version)");
  t.status(await reject(jar, c.id), 409, "reject an APPROVED contribution");
  t.eq((await contribRow(c.id)).status, "APPROVED", "stays APPROVED");
  const rej = await mkContribution("ap5r");
  t.status(await reject(jar, rej.id), 200, "reject");
  const f2 = await fp(rej);
  t.status(await approve(jar, rej.id, { title: songName("After Reject"), artist: "Fixture Band", label: "L" }), 409, "approve a REJECTED contribution");
  t.eq(await fp(rej), f2, "a rejected suggestion stays rejected, no song or version");
  const missing = await approve(jar, ZERO_UUID, body);
  t.status(missing, 404, "unknown id");
  t.eq(code(missing), "NOT_FOUND", "code NOT_FOUND (api.md lead)");
  for (const id of ["not-a-uuid", "123", "..%2F..%2Fx", "%27%20OR%201%3D1"]) t.status(await approve(jar, id, body), 404, `malformed id ${id}`);
  const rc = await mkContribution("ap5x");
  const t0 = { songs: await songTotal(), versions: await versionTotal() };
  const results = await Promise.all(Array.from({ length: 5 }, () => approve(jar, rc.id, { title: songName("Race"), artist: "Fixture Band", label: "L" })));
  t.eq(results.map((r) => r.status).sort(), [200, 409, 409, 409, 409], "5 parallel approves: exactly one 200, four 409");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM karaoke_versions WHERE video_id = ${rc.videoId}`), 1, "exactly one version");
  t.eq({ songs: (await songTotal()) - t0.songs, versions: (await versionTotal()) - t0.versions }, { songs: 1, versions: 1 }, "exactly one song and one version added");
  const mix = await mkContribution("ap5m");
  const [a, b] = await Promise.all([approve(jar, mix.id, { title: songName("Mix"), artist: "Fixture Band", label: "L" }), reject(jar, mix.id)]);
  t.ok((a.status === 200 && b.status === 409) || (a.status === 409 && b.status === 200), `approve racing reject: one winner (approve ${a.status}, reject ${b.status})`);
  const final = (await contribRow(mix.id)).status as string;
  const vv = await versionByVideo(mix.videoId);
  t.ok((final === "APPROVED" && !!vv) || (final === "REJECTED" && !vv), `consistent end state: ${final}, version ${vv ? "exists" : "absent"}`);
});

sc("AP6", "approve makes the new version default when the old default is UNAVAILABLE; exactly one default remains", async (t) => {
  const jar = await admin();
  const song = await mkSong("old default dead");
  const old = await mkVersion(song.id, "olddead", { status: "UNAVAILABLE", isDefault: true, source: "seed", failureCount: 2, rooms: ["a", "b"] });
  await mkVersion(song.id, "otherpub", { isDefault: false });
  const c = await mkContribution("ap6");
  t.status(await approve(jar, c.id, { title: song.title, artist: song.artist, label: "Fresh" }), 200, "approve onto a song whose default is UNAVAILABLE (no makeDefault)");
  const defaults = (await versionsOfSong(song.id)).filter((x) => x.is_default);
  t.eq(defaults.length, 1, "exactly one default");
  t.eq(defaults[0]?.video_id, c.videoId, "the new PUBLISHED version is the default (plan Approach 7: auto when no PUBLISHED default)");
  const o = await versionRow(old.id);
  t.eq([o.is_default, o.status, o.failure_count], [false, "UNAVAILABLE", 2], "old default cleared but otherwise untouched (still hidden, counts kept)");
});

sc("AP7", "makeDefault: false keeps the PUBLISHED default; true moves it; one default always", async (t) => {
  const jar = await admin();
  const song = await mkSong("make default");
  const main = await mkVersion(song.id, "maindef", { isDefault: true, source: "seed" });
  const c1 = await mkContribution("ap7a");
  t.status(await approve(jar, c1.id, { title: song.title, artist: song.artist, label: "L" }), 200, "approve, no makeDefault");
  t.eq((await versionByVideo(c1.videoId))?.is_default, false, "not default");
  t.eq((await versionRow(main.id)).is_default, true, "old default kept");
  const c2 = await mkContribution("ap7b");
  t.status(await approve(jar, c2.id, { title: song.title, artist: song.artist, label: "L", makeDefault: false }), 200, "approve makeDefault false");
  t.eq((await versionByVideo(c2.videoId))?.is_default, false, "not default");
  const c3 = await mkContribution("ap7c");
  t.status(await approve(jar, c3.id, { title: song.title, artist: song.artist, label: "L", makeDefault: true }), 200, "approve makeDefault true");
  t.eq((await versionByVideo(c3.videoId))?.is_default, true, "new version default");
  t.eq((await versionRow(main.id)).is_default, false, "old default cleared in the same change");
  t.eq((await versionsOfSong(song.id)).filter((x) => x.is_default).length, 1, "exactly one default");
  const found = (await search(await mkViewer(), { q: song.title })).find((s) => s.id === song.id);
  t.eq(((found?.versions as Json[]) ?? []).filter((x) => x.isDefault).map((x) => x.videoId), [c3.videoId], "songbook marks the new default");
  const c4 = await mkContribution("ap7d");
  const weird = await approve(jar, c4.id, { title: song.title, artist: song.artist, label: "L", makeDefault: "yes" });
  t.ok(weird.status < 500, `makeDefault "yes" never 5xx (got ${weird.status})`);
});

sc("AP8", "two suggestions approved at once for a brand-new song: one song, two versions, one default", async (t) => {
  const jar = await admin();
  const title = songName("Parallel New");
  const artist = "Fixture Band";
  const a = await mkContribution("ap8a");
  const b = await mkContribution("ap8b");
  const rs = await Promise.all([approve(jar, a.id, { title, artist, label: "L" }), approve(jar, b.id, { title: title.toUpperCase(), artist: artist.toLowerCase(), label: "L" })]);
  t.eq(rs.map((r) => r.status), [200, 200], "both succeed (no 5xx on the unique-index race)");
  const songs = await songsLike(title, artist);
  t.eq(songs.length, 1, "exactly one song");
  const vs = await versionsOfSong(songs[0]?.id ?? ZERO_UUID);
  t.eq(vs.length, 2, "two versions on it");
  t.eq(vs.filter((x) => x.is_default).length, 1, "exactly one default");
});

sc("RJ1", "reject: REJECTED, no song, stays out of the songbook, same video can never be suggested again", async (t) => {
  const jar = await admin();
  const v = await mkViewer();
  const title = songName("Rejected Hint");
  const c = await mkContribution("rj1", { title, artist: `${TAG} RA` });
  const before = { songs: await songTotal(), versions: await versionTotal(), contribs: await contribTotal() };
  t.status(await reject(jar, c.id), 200, "reject");
  const row = await contribRow(c.id);
  t.eq(row.status, "REJECTED", "REJECTED");
  t.ok(row.reviewed_at !== null, "reviewed_at set");
  t.eq({ songs: await songTotal(), versions: await versionTotal(), contribs: await contribTotal() }, before, "no song, version or contribution row created or removed");
  t.ok(!(await search(v, { q: title })).some((x) => x.title === title), "suggested title not in the songbook (search is fuzzy: compare exact titles)");
  t.ok(!hasVideo(await search(v, {}), c.videoId), "video not in the default list");
  t.status(await reserveWithContribute(v, c.videoId, { title: "Again", artist: "Again", version: "Again" }), [200, 201], "the guest can still reserve the pasted video (a private room action)");
  t.eq(await contribTotal(), before.contribs, "no new contribution row");
  const after = await contribRow(c.id);
  t.eq([after.status, after.suggested_title], ["REJECTED", title], "still REJECTED, hints not overwritten");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM catalog_contributions WHERE video_id = ${c.videoId}`), 1, "one row for the video");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM karaoke_versions WHERE video_id = ${c.videoId}`), 0, "no version for it");
});

sc("RJ2", "reject non-PENDING / unknown / malformed id; parallel rejects have one winner", async (t) => {
  const jar = await admin();
  const c = await mkContribution("rj2");
  t.status(await reject(jar, c.id), 200, "reject");
  const f = await fp(c);
  const again = await reject(jar, c.id);
  t.status(again, 409, "reject twice");
  t.eq(code(again), "ALREADY_REVIEWED", "code (api.md lead)");
  t.eq(await fp(c), f, "unchanged");
  const ap = await mkContribution("rj2a", { status: "APPROVED" });
  t.status(await reject(jar, ap.id), 409, "reject an APPROVED contribution");
  t.eq((await contribRow(ap.id)).status, "APPROVED", "stays APPROVED");
  const missing = await reject(jar, ZERO_UUID);
  t.status(missing, 404, "unknown id");
  t.eq(code(missing), "NOT_FOUND", "NOT_FOUND");
  for (const id of ["nope", "0", "%00"]) t.status(await reject(jar, id), 404, `malformed id ${id}`);
  const r1 = await mkContribution("rj2p");
  const rs = await Promise.all(Array.from({ length: 4 }, () => reject(jar, r1.id)));
  t.eq(rs.map((r) => r.status).sort(), [200, 409, 409, 409], "4 parallel rejects: one 200, three 409");
  const junk = await post(rejectPath((await mkContribution("rj2b")).id), { jar, rawBody: "x".repeat(20_000) });
  t.ok(junk.status < 500, `a 20 kB junk body on a body-less route is never 5xx (got ${junk.status})`);
});

sc("RS1", "restore UNAVAILABLE -> PUBLISHED, failure_count 0, last_failure_rooms []; visible again; default flag kept", async (t) => {
  const jar = await admin();
  const v = await mkViewer();
  const song = await mkSong("restore me");
  const dead = await mkVersion(song.id, "deadone", { status: "UNAVAILABLE", isDefault: true, source: "seed", failureCount: 2, rooms: ["roomA", "roomB"] });
  t.ok(!hasVideo(await search(v, { q: song.title }), dead.videoId), "hidden before restore");
  t.status(await restore(jar, dead.id), 200, "restore");
  const row = await versionRow(dead.id);
  t.eq([row.status, row.failure_count, row.last_failure_rooms], ["PUBLISHED", 0, []], "PUBLISHED, counts reset (plan Approach 8)");
  t.eq([row.is_default, row.song_id, row.label, row.source, row.video_id], [true, song.id, "deadone", "seed", dead.videoId], "everything else untouched");
  t.ok(hasVideo(await search(v, { q: song.title }), dead.videoId), "visible in the songbook again");
  const f = await fp(undefined, dead.id);
  const again = await restore(jar, dead.id);
  t.status(again, 409, "restore twice");
  t.eq(code(again), "NOT_UNAVAILABLE", "code NOT_UNAVAILABLE (api.md lead)");
  t.eq(await fp(undefined, dead.id), f, "unchanged");
  const pub = await mkVersion(song.id, "pubone", { failureCount: 1, rooms: ["roomZ"] });
  t.status(await restore(jar, pub.id), 409, "restore a PUBLISHED version");
  t.eq((await versionRow(pub.id)).failure_count, 1, "its failure history was not reset");
  const pend = await mkVersion(song.id, "pendone", { status: "PENDING" });
  t.status(await restore(jar, pend.id), 409, "restore a PENDING-status version");
  t.eq((await versionRow(pend.id)).status, "PENDING", "stays PENDING (never published by restore)");
  const missing = await restore(jar, ZERO_UUID);
  t.status(missing, 404, "unknown id");
  t.eq(code(missing), "NOT_FOUND", "NOT_FOUND");
  for (const id of ["nope", "1", "%00"]) t.status(await restore(jar, id), 404, `malformed id ${id}`);
  const songless = await mkVersion(null, "songless", { status: "UNAVAILABLE", failureCount: 2, rooms: ["a", "b"] });
  t.status(await restore(jar, songless.id), 200, "a songless UNAVAILABLE version can be restored");
  const par = await mkVersion(song.id, "parallel1", { status: "UNAVAILABLE", failureCount: 2, rooms: ["a", "b"] });
  const rs = await Promise.all(Array.from({ length: 4 }, () => restore(jar, par.id)));
  t.eq(rs.map((x) => x.status).sort(), [200, 409, 409, 409], "4 parallel restores: one 200, three 409");
});

sc("SB1", "unapproved contributions never appear in the songbook; UNAVAILABLE / PENDING versions never appear", async (t) => {
  const v = await mkViewer();
  const title = songName("Pending Hint");
  const c = await mkContribution("sb1", { title, artist: `${TAG} Pa` });
  const rejected = await mkContribution("sb1r", { title: songName("Rejected Hint 2"), artist: `${TAG} Pa`, status: "REJECTED" });
  const song = await mkSong("version states");
  const pub = await mkVersion(song.id, "sbpub", { isDefault: true });
  const dead = await mkVersion(song.id, "sbdead", { status: "UNAVAILABLE" });
  const pend = await mkVersion(song.id, "sbpend", { status: "PENDING" });
  t.ok(!(await search(v, { q: title })).some((x) => x.title === title), "pending suggestion title: no song with that title (search is fuzzy: compare exact titles)");
  t.ok(!(await search(v, { q: `${TAG} Pa` })).some((x) => x.artist === `${TAG} Pa`), "pending suggestion artist: no song with that artist");
  t.ok(!hasVideo(await search(v, {}), c.videoId) && !hasVideo(await search(v, { q: c.videoId }), c.videoId), "pending video id: not found");
  t.ok(!hasVideo(await search(v, { q: rejected.videoId }), rejected.videoId), "rejected video: not found");
  const found = (await search(v, { q: song.title })).find((s) => s.id === song.id);
  const listed = ((found?.versions as Json[]) ?? []).map((x) => x.videoId);
  t.eq(listed, [pub.videoId], "only the PUBLISHED version is listed");
  t.ok(!listed.includes(dead.videoId) && !listed.includes(pend.videoId), "UNAVAILABLE and PENDING versions hidden");
});

sc("SB2", "seeded catalog is searchable (title, chip); no duplicate songs and no song with two defaults", async (t) => {
  const v = await mkViewer();
  const seedSong = await one(sql`SELECT s.title FROM songs s JOIN karaoke_versions x ON x.song_id = s.id AND x.source = 'seed' AND x.status = 'PUBLISHED' WHERE s.title NOT LIKE ${TAG + "%"} LIMIT 1`);
  t.ok(!!seedSong, "the seed was imported (some seed song exists)");
  t.ok((await search(v, { q: String(seedSong?.title) })).some((s) => s.title === seedSong?.title), "a seeded song is found by its title");
  const popular = await search(v, { category: "Popular" });
  t.ok(popular.length > 0 && popular.length <= 20, `chip Popular lists 1-20 songs (${popular.length})`);
  t.eq((await sql`SELECT lower(title) AS t FROM songs GROUP BY lower(title), lower(artist) HAVING count(*) > 1`).length, 0, "no duplicate (title, artist) songs anywhere");
  t.eq((await sql`SELECT song_id FROM karaoke_versions WHERE is_default GROUP BY song_id HAVING count(*) > 1`).length, 0, "no song has two defaults");
});

sc("CT1", "a guest's contribute creates one PENDING contribution with no room or person data; re-suggesting changes nothing", async (t) => {
  const v1 = await mkViewer();
  const v2 = await mkViewer();
  const videoId = vid("ct1");
  const before = await contribTotal();
  t.status(await reserveWithContribute(v1, videoId, { title: `${TAG} CT Title`, artist: `${TAG} CT Artist`, version: "CT label" }), 201, "reserve with contribute");
  t.eq(await contribTotal(), before + 1, "one contribution");
  const row = await one(sql`SELECT * FROM catalog_contributions WHERE video_id = ${videoId}`);
  t.eq([row?.status, row?.suggested_title, row?.suggested_artist, row?.suggested_version, row?.reviewed_at], ["PENDING", `${TAG} CT Title`, `${TAG} CT Artist`, "CT label", null], "PENDING with the hints");
  const cols = (await sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'catalog_contributions' ORDER BY column_name`).map((c) => c.column_name);
  t.eq(cols, ["created_at", "id", "reviewed_at", "status", "suggested_artist", "suggested_title", "suggested_version", "video_id"], "table has no room / participant / name column (plan 5.11)");
  const flat = JSON.stringify(row);
  t.ok(![v1.roomId, v1.pid, v1.hostName, v1.guestName, v1.code].some((s) => s && flat.includes(s)), "row contains no room id, person id, name or code");
  t.status(await reserveWithContribute(v2, videoId, { title: "Other Title", artist: "Other", version: "Other" }), [200, 201], "another room suggests the same video");
  t.eq(await contribTotal(), before + 1, "still one contribution");
  t.eq((await contribRow(row.id)).suggested_title, `${TAG} CT Title`, "first hints kept");
  t.ok(!hasVideo(await search(await mkViewer(), { q: `${TAG} CT Title` }), videoId), "pending: not in the songbook");
});

sc("PG1", "/admin signed out: sign-in form, noindex, no lists; expired / unknown cookie shows the session-ended notice", async (t) => {
  const c = await mkContribution("pg1", { title: `${TAG} Visible?`, artist: "x" });
  const r = await get("/admin");
  t.status(r, 200, "GET /admin");
  t.ok(/<input/i.test(r.text) && /token/i.test(r.text), "token form present");
  t.ok(!r.text.includes(c.videoId) && !r.text.includes(`${TAG} Visible?`), "no pending data to a signed-out visitor");
  t.ok(!/Your session ended/i.test(r.text), "no 'session ended' notice without a cookie");
  const tag = r.headers.get("x-robots-tag") ?? "";
  t.ok(/noindex/i.test(tag), `X-Robots-Tag noindex (plan Approach 6), got "${tag}"`);
  t.ok(/<meta[^>]+name="robots"[^>]+noindex/i.test(r.text) || /<meta[^>]+noindex[^>]+name="robots"/i.test(r.text), "robots meta noindex (plan Approach 6)");
  const s = await signIn();
  await sql`UPDATE admin_sessions SET expires_at = now() - interval '1 minute' WHERE hash = ${s.hash}`;
  const exp = await get("/admin", { jar: s.jar });
  t.status(exp, 200, "expired cookie page");
  t.ok(/Your session ended\. Sign in again\./.test(plain(exp.text)), "notice 'Your session ended. Sign in again.' (plan Approach 6)");
  t.ok(!exp.text.includes(c.videoId), "no data on the expired page");
  const forged = await get("/admin", { jar: jarWith(SESSION_COOKIE, "cd".repeat(32)) });
  t.ok(/Your session ended\. Sign in again\./.test(plain(forged.text)), "unknown cookie gets the same notice");
  t.ok(/Disallow:\s*\/admin/i.test((await get("/robots.txt")).text), "robots.txt disallows /admin (plan Approach 6)");
});

sc("PG2", "/admin signed in: pending + hidden lists, 'Title unavailable' without cache, no room or person data; rows leave after reject / restore", async (t) => {
  const jar = await admin();
  const v = await mkViewer();
  const c = await mkContribution("pg2", { title: `${TAG} Pg Title`, artist: `${TAG} Pg Artist` });
  t.status(await reserveWithContribute(v, vid("pg2r"), { title: `${TAG} FromRoom`, artist: "Room Artist", version: "v" }), 201, "room contribution");
  const song = await mkSong("page hidden");
  const dead = await mkVersion(song.id, "pghidden", { status: "UNAVAILABLE", failureCount: 2, rooms: ["a", "b"] });
  const page = await get("/admin", { jar });
  t.status(page, 200, "GET /admin");
  const text = plain(page.text);
  t.ok(page.text.includes(c.videoId), "pending video id on the page");
  t.ok(/Title unavailable/i.test(text), "'Title unavailable' for a video with no cache row");
  t.ok(/suggestions/i.test(text), "song suggestions heading");
  t.ok(page.text.includes(dead.videoId), "UNAVAILABLE version listed");
  t.ok(text.includes(song.title), "hidden version shows its song title");
  t.eq([v.roomId, v.pid, v.hostName, v.guestName, v.code, v.roomName].filter((s) => s && page.text.includes(s)), [], "no room id, person id, name or room code in the admin page (plan 5.11)");
  t.ok(/noindex/i.test(page.headers.get("x-robots-tag") ?? ""), "noindex on the signed-in page too");
  t.status(await restore(jar, dead.id), 200, "restore it");
  t.ok(!(await get("/admin", { jar })).text.includes(dead.videoId), "restored version leaves the hidden list");
  t.status(await reject(jar, c.id), 200, "reject it");
  t.ok(!(await get("/admin", { jar })).text.includes(c.videoId), "rejected suggestion leaves the pending list");
});

sc("PG3", "/admin pending list is oldest first, capped at 50, heading shows the full count", async (t) => {
  const jar = await admin();
  const batch: Contribution[] = [];
  for (let i = 0; i < 53; i++) batch.push(await mkContribution(`pg3${String(i).padStart(2, "0")}`, { createdAt: new Date(Date.UTC(2001, 0, 1, 0, i)).toISOString() }));
  const total = await count(sql`SELECT count(*)::int AS n FROM catalog_contributions WHERE status = 'PENDING'`);
  const page = await get("/admin", { jar });
  const shown = batch.map((b, i) => (page.text.includes(b.videoId) ? i : -1)).filter((i) => i >= 0);
  t.eq(shown, Array.from({ length: 50 }, (_, i) => i), "the 50 oldest are listed, the 3 newest are not");
  const m = /suggestions\s*\(?\s*(\d+)/i.exec(plain(page.text));
  t.eq(Number(m?.[1]), total, `heading shows the full pending count (${total})`);
  await sql`DELETE FROM catalog_contributions WHERE video_id = ANY(${batch.map((b) => b.videoId)})`;
});

sc("PG4", "after sign-out the old cookie sees the sign-in form, not the lists", async (t) => {
  const s = await signIn();
  const c = await mkContribution("pg4", { title: `${TAG} Pg4` });
  const stale = s.jar.clone();
  t.ok((await get("/admin", { jar: s.jar })).text.includes(c.videoId), "signed in: list visible");
  t.status(await del("/api/admin/session", { jar: s.jar }), 200, "sign out");
  const page = await get("/admin", { jar: stale });
  t.ok(/<input/i.test(page.text), "form shown");
  t.ok(!page.text.includes(c.videoId), "no data after sign-out");
});

sc("RL2", "sign-in global limit: 50 a minute for everyone -> 429 even for the right token from a fresh address; recovers after a minute", async (t) => {
  let limited: Res | undefined;
  let n = 0;
  for (; n < 70 && !limited; n++) {
    const r = await post("/api/admin/session", { body: { token: "g".repeat(40) } });
    if (r.status === 429) limited = r;
    else t.eq(r.status, 401, `attempt ${n + 1} is 401 until the limit`);
  }
  t.ok(!!limited, `a 429 appeared within 70 attempts from distinct addresses (n=${n})`);
  if (limited) {
    t.eq(code(limited), "RATE_LIMITED", "code");
    const good = await post("/api/admin/session", { body: { token: ADMIN_TOKEN } });
    t.eq(good.status, 429, "the right token from a fresh address is refused while the global limit holds");
    t.ok(!adminCookie(good), "no cookie");
  }
  await sleep(65_000);
  attempts.length = 0;
  t.ok(!!(await signIn()).hash, "sign-in works again after a minute");
});

sc("LG1", "server log never holds the ADMIN_TOKEN, a session cookie value or a session hash", async (t) => {
  const file = process.env.CONTRACT_SERVER_LOG;
  if (!file) {
    t.ok(true, "skipped: CONTRACT_SERVER_LOG not set");
    return;
  }
  const log = readFileSync(file, "utf8");
  t.ok(log.length > 0, "log not empty");
  t.ok(!log.includes(ADMIN_TOKEN), "ADMIN_TOKEN never logged");
  const seen = [...secrets, ...createdHashes].filter((s) => s.length >= 20);
  t.eq(seen.filter((s) => log.includes(s)).length, 0, `none of ${seen.length} session values / hashes appear in the log`);
});

sc("X1", "every error response is {error:{code,message[,details]}}; no 5xx; no internals leaked", async (t) => {
  const malformed = errorLog.filter((e) => {
    if (!e.where.includes("/api/")) return false;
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
  const leak = errorLog.filter((e) => /postgres|drizzle|stack|node_modules|\bat \w+ \(|select .* from|ECONN|relation "/i.test(e.text) || (ADMIN_TOKEN && e.text.includes(ADMIN_TOKEN)));
  t.eq(leak.map((e) => `${e.where} ${e.text.slice(0, 80)}`), [], "no internals or token in error messages");
});

// =====================================================================================================
// Scenario for a server started WITHOUT ADMIN_TOKEN (run with --no-admin)
// =====================================================================================================
na("NA1", "ADMIN_TOKEN unset: the page and every route answer 404, nothing is created", async (t) => {
  const page = await get("/admin");
  t.status(page, 404, "GET /admin");
  t.ok(!/<input[^>]+type="password"/i.test(page.text) && !/Birit admin/i.test(plain(page.text)), "no admin UI in the 404 body");
  const fake = jarWith(SESSION_COOKIE, "ab".repeat(32));
  const calls: [string, Res][] = [
    ["POST session", await post("/api/admin/session", { body: { token: "t".repeat(40) } })],
    ["POST session (no body)", await post("/api/admin/session")],
    ["DELETE session", await del("/api/admin/session")],
    ["DELETE session + cookie", await del("/api/admin/session", { jar: fake })],
    ["approve", await approve(undefined, ZERO_UUID, { title: "T", artist: "A" })],
    ["approve + cookie", await approve(fake, ZERO_UUID, { title: "T", artist: "A" })],
    ["approve (no body)", await post(approvePath(ZERO_UUID))],
    ["approve ({})", await approve(undefined, ZERO_UUID, {})],
    ["approve (malformed JSON)", await approve(undefined, ZERO_UUID, undefined, { rawBody: "{oops" })],
    ["approve (malformed id)", await approve(undefined, "not-a-uuid", { title: "T", artist: "A" })],
    ["POST session ({})", await post("/api/admin/session", { body: {} })],
    ["POST session (malformed JSON)", await post("/api/admin/session", { rawBody: "{oops" })],
    ["POST session (token number)", await post("/api/admin/session", { body: { token: 5 } })],
    ["reject", await reject(undefined, ZERO_UUID)],
    ["reject + cookie", await reject(fake, ZERO_UUID)],
    ["restore", await restore(undefined, ZERO_UUID)],
    ["restore + cookie", await restore(fake, ZERO_UUID)],
  ];
  for (const [name, r] of calls) {
    t.status(r, 404, name);
    t.ok(!adminCookie(r), `${name}: no cookie`);
  }
  const before = await sessionTotal();
  t.status(await post("/api/admin/session", { body: { token: "a".repeat(64) } }), 404, "even a 64-char token gets 404");
  t.eq(await sessionTotal(), before, "no session row");
  const ip = newIp();
  const codes: number[] = [];
  for (let i = 0; i < 8; i++) codes.push((await post("/api/admin/session", { body: { token: "t".repeat(40) }, ip })).status);
  t.eq(codes, Array(8).fill(404), "repeated attempts stay 404 (never 401 or 429: the feature does not exist)");
  t.status(await post("/api/admin/session", { body: { token: "t".repeat(40) }, origin: "http://evil.example" }), 403, "cross-origin is still refused by the proxy (403 FORBIDDEN_ORIGIN)");
});

// ---------- cleanup + runner ----------
// Rows present before the run (rooms and sessions belong to this dedicated contract database, so anything new is ours).
const baseline = { rooms: new Set<string>(), sessions: new Set<string>() };
async function cleanup() {
  try {
    await sql`DELETE FROM catalog_contributions WHERE suggested_title LIKE ${TAG + "%"} OR video_id = ANY(${vids})`;
    await sql`DELETE FROM karaoke_versions WHERE video_id = ANY(${vids})`;
    await sql`DELETE FROM songs WHERE title LIKE ${TAG + "%"}`;
    await sql`DELETE FROM video_metadata_cache WHERE video_id = ANY(${vids})`;
    await sql`DELETE FROM rooms WHERE NOT (id = ANY(${[...baseline.rooms]}))`;
    await sql`DELETE FROM admin_sessions WHERE NOT (hash = ANY(${[...baseline.sessions]}))`;
  } catch (e) {
    console.error(`cleanup problem: ${(e as Error).message}`);
  }
}

async function warmUp() {
  await Promise.allSettled([
    post("/api/admin/session", { body: { token: "warm".repeat(10) } }),
    del("/api/admin/session"),
    approve(undefined, ZERO_UUID, { title: "w", artist: "w" }),
    reject(undefined, ZERO_UUID),
    restore(undefined, ZERO_UUID),
    get("/admin"),
    get("/robots.txt"),
    post("/api/rooms", { body: { hostName: "warm" }, idem: key() }),
  ]);
  attempts.push(Date.now(), Date.now());
  errorLog.length = 0;
  serverErrors.length = 0;
}

async function main() {
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : undefined;
  try {
    await sql`SELECT 1 FROM admin_sessions LIMIT 1`;
  } catch (e) {
    console.error(`Setup: ${DB_URL} has no migrated slice-5 schema; start the dev server against it first (docs/contracts/slice-5-admin.md). ${(e as Error).message}`);
    process.exit(2);
  }
  (await sql`SELECT id FROM rooms`).forEach((r) => baseline.rooms.add(r.id as string));
  (await sql`SELECT hash FROM admin_sessions`).forEach((r) => baseline.sessions.add(r.hash as string));
  try {
    const h = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(20_000) });
    if (h.status !== 200) throw new Error(`health ${h.status}`);
  } catch (e) {
    console.error(`Setup: app not reachable at ${BASE} (${(e as Error).message}).`);
    process.exit(2);
  }
  if (!NO_ADMIN) {
    try {
      if (!(await fetch(`${process.env.CONTRACT_OEMBED_STUB ?? "http://localhost:3141"}/health`, { signal: AbortSignal.timeout(5000) })).ok) throw new Error("bad health");
    } catch (e) {
      console.error(`Setup: oEmbed stub not reachable (OEMBED_STUB_PORT=3141 node scripts/contract/oembed-stub.mjs). ${(e as Error).message}`);
      process.exit(2);
    }
    const probe = await fetch(`${BASE}/admin`, { signal: AbortSignal.timeout(30_000) });
    if (probe.status === 404) {
      console.error("Setup: the server answers 404 on /admin, so it runs without ADMIN_TOKEN. Start it with the token (or use --no-admin against it).");
      process.exit(2);
    }
    const seeded = await count(sql`SELECT count(*)::int AS n FROM songs WHERE title NOT LIKE ${"ZZAC%"}`);
    if (seeded < 10) console.error(`Warning: only ${seeded} songs in the catalog; start the server with CATALOG_IMPORT=on so SB2 / AP3 have seed data.`);
    await warmUp();
  }
  const mode = NO_ADMIN ? "na" : "admin";
  const wanted = (only ?? "").split(",").filter(Boolean);
  const matches = (s: Scenario) => s.mode === mode && (!wanted.length || wanted.some((w) => s.id === w || (w.endsWith("*") && s.id.startsWith(w.slice(0, -1)))));
  const picked = scenarios.filter(matches);
  const last = ["RL2", "LG1", "X1"];
  const order = [...picked.filter((s) => !last.includes(s.id)), ...last.map((id) => picked.find((s) => s.id === id)).filter((s): s is Scenario => !!s)];
  let pass = 0;
  const failed: string[] = [];
  for (const s of order) {
    currentScenario = s.id;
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
      const limit = s.id === "RL2" ? 180_000 : SCENARIO_DEADLINE_MS;
      const guard = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`[${s.id}] scenario exceeded ${limit / 1000}s; requests in flight: ${[...inflight].join(" | ") || "none (stuck in a database query or a rate-limit wait)"}`)), limit)));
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
      console.log(`       repro: CONTRACT_ADMIN_TOKEN=$ADMIN_TOKEN timeout 120 node scripts/contract/admin.ts ${NO_ADMIN ? "--no-admin " : ""}--only ${s.id}`);
    }
  }
  await cleanup();
  console.log(`\n${pass}/${order.length} scenarios passed, ${failed.length} failed${failed.length ? `: ${failed.join(", ")}` : ""}`);
  await sql.end({ timeout: 2 });
  process.exit(failed.length ? 1 : 0);
}
main().catch(async (e) => {
  console.error(e);
  await cleanup().catch(() => undefined);
  process.exit(2);
});
