// Golden contract for slice 1 (rooms, join, recover, invite, approve/remove, snapshot, SSE, health).
// Spec: docs/plans/mvp.md + docs/brief.md. Table of expectations: docs/contracts/slice-1-rooms.md.
// Run: timeout 300 node scripts/contract/rooms.ts   (one scenario: --only J3, or a family: --only J*)
// Exit 0 all pass, 1 any fail, 2 setup problem. A `timeout` exit of 124 is a FAIL; never retry with a longer timeout.
import postgres from "postgres";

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

// =====================================================================
// H  health
// =====================================================================
sc("H1", "GET /api/health is 200 {ok:true}", async (t) => {
  const r = await get("/api/health");
  t.status(r, 200, "health");
  t.eq(r.json?.ok, true, "ok:true");
});

// =====================================================================
// C  create
// =====================================================================
sc("C1", "create: host cookie + recovery code + default settings; no secret in body", async (t) => {
  const jar = new Jar();
  const r = await post("/api/rooms", { jar, body: { hostName: "Ate Lyn" } });
  t.status(r, 201, "create status");
  const id = r.json?.data?.id;
  t.ok(UUID.test(id), "data.id is a uuid");
  const rc = r.json?.data?.recoveryCode;
  t.ok(typeof rc === "string" && rc.length === 8 && CROCKFORD.test(rc), `recovery code is 8 Crockford chars (got ${rc})`);
  t.eq(Object.keys(r.json?.data ?? {}).sort().join(), "id,recoveryCode", "body exposes only id + recoveryCode (no token/hash)");
  const cookie = r.setCookies.find((c) => c.startsWith(`birit_r_${id}=`));
  t.ok(cookie, "Set-Cookie birit_r_<roomId>");
  t.ok(/HttpOnly/i.test(cookie ?? ""), "cookie HttpOnly");
  t.ok(/SameSite=lax/i.test(cookie ?? ""), "cookie SameSite=Lax");
  t.ok(/Path=\//i.test(cookie ?? ""), "cookie Path=/");
  t.ok(/Max-Age=\d+/i.test(cookie ?? ""), "cookie has Max-Age (persistent host session, brief s6)");
  const token = jar.tokenFor(id) ?? "";
  t.ok(token.length >= 32, "cookie token is long/unpredictable (>=32 chars)");
  t.ok(token !== rc && !token.includes(rc), "cookie is not the recovery code");
  t.ok(/no-store/.test(r.headers.get("cache-control") ?? ""), "Cache-Control no-store");
  const s = await snap({ id }, jar);
  t.status(s, 200, "host snapshot");
  const d = s.json.data;
  t.eq(d.me.role, "HOST", "me.role HOST");
  t.eq(d.me.name, "Ate Lyn", "me.name");
  t.eq(d.room.status, "OPEN", "room OPEN");
  t.ok(typeof d.room.code === "string" && d.room.code.length === 6 && CROCKFORD.test(d.room.code), "room code 6 Crockford chars");
  t.eq(sortKeys(d.room.settings), sortKeys({ queueMode: "fair", maxPending: 3, guestApproval: false, autoAdvance: true, guestPlayback: false, countdownS: 5, reservationsOpen: true }), "brief s6 default settings");
  t.ok(typeof d.room.name === "string" && d.room.name.length > 0, "room name auto-generated when omitted");
  t.eq(d.participants.length, 1, "only the host in the room");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${id} AND role = 'HOST'`), 1, "exactly one HOST row");
  t.eq((await liveInvites(id)).live, 1, "one live invite token (brief s6)");
});

sc("C2", "create: same Idempotency-Key replays the same room, no second room", async (t) => {
  const ip = newIp();
  const k = key();
  const before = await roomCount();
  const a = await post("/api/rooms", { ip, idem: k, body: { hostName: "Retry" } });
  const jarB = new Jar();
  const b = await post("/api/rooms", { ip, idem: k, jar: jarB, body: { hostName: "Retry" } });
  t.status(a, 201, "first");
  t.status(b, [200, 201], "replay");
  t.eq(b.json?.data?.id, a.json?.data?.id, "same room id");
  t.eq(b.json?.data?.recoveryCode, a.json?.data?.recoveryCode, "same recovery code");
  t.ok(jarB.tokenFor(a.json.data.id), "replay re-sets the host cookie");
  t.eq((await roomCount()) - before, 1, "exactly one room row created");
  const c = await post("/api/rooms", { ip, body: { hostName: "Retry" } });
  t.ok(c.json?.data?.id && c.json.data.id !== a.json.data.id, "new key makes a new room");
});

sc("C3", "create: missing/invalid Idempotency-Key refused, nothing created", async (t) => {
  const before = await roomCount();
  const r1 = await post("/api/rooms", { idem: null, body: { hostName: "NoKey" } });
  t.status(r1, "4xx", "missing key");
  t.envelope(r1, "missing key envelope");
  t.status(await post("/api/rooms", { idem: "short", body: { hostName: "BadKey" } }), "4xx", "malformed key");
  t.eq(await roomCount(), before, "no room created");
});

sc("C4", "create: host name validation refused; Unicode accepted; bidi stripped", async (t) => {
  const before = await roomCount();
  const bad: [string, unknown][] = [
    ["empty", ""],
    ["whitespace", "   "],
    ["31 chars", "a".repeat(31)],
    ["NUL", "A\u0000B"],
    ["BEL", "A\u0007"],
    ["DEL", "A\u007F"],
    ["only bidi override", "‮‮"],
    ["number", 123],
    ["null", null],
  ];
  for (const [label, hostName] of bad) {
    const r = await post("/api/rooms", { body: { hostName } });
    t.status(r, "4xx", `hostName ${label} refused`);
    if (r.status >= 400 && r.status < 500) t.envelope(r, `hostName ${label} envelope`);
  }
  t.status(await post("/api/rooms", { body: {} }), "4xx", "missing hostName refused");
  t.eq(await roomCount(), before, "no room created by any refused request");
  t.status(await post("/api/rooms", { jar: new Jar(), body: { hostName: "Niño 🎤", roomName: "Ñandú Night 🎶" } }), 201, "Unicode host + room name accepted");
  const jar = new Jar();
  const r = await post("/api/rooms", { jar, body: { hostName: "Ho‮st" } });
  t.status(r, 201, "bidi override in host name is stripped, not refused");
  const s = await snap({ id: r.json.data.id }, jar);
  t.eq(s.json?.data?.me?.name, "Host", "stored name has U+202E removed");
  t.ok(!s.json?.data?.room?.name?.includes("‮"), "generated room name has no bidi override");
});

sc("C5", "create: settings honoured, out-of-range refused, guestPlayback cannot be enabled", async (t) => {
  const jar = new Jar();
  const r = await post("/api/rooms", { jar, body: { hostName: "Cfg", settings: { guestApproval: true, queueMode: "fifo", maxPending: 5, guestPlayback: true } } });
  t.status(r, 201, "create with settings");
  const s = (await snap({ id: r.json.data.id }, jar)).json.data.room.settings;
  t.eq(s.guestApproval, true, "guestApproval honoured");
  t.eq(s.queueMode, "fifo", "queueMode honoured");
  t.eq(s.maxPending, 5, "maxPending honoured");
  t.eq(s.guestPlayback, false, "guestPlayback stays disabled (brief s6: Guest playback control = Disabled)");
  for (const bad of [{ maxPending: 0 }, { maxPending: 11 }, { queueMode: "random" }, { guestApproval: "yes" }]) {
    t.status(await post("/api/rooms", { body: { hostName: "Bad", settings: bad } }), "4xx", `settings ${JSON.stringify(bad)} refused`);
  }
});

sc("C6", "create: missing or foreign Origin refused (CSRF), nothing created", async (t) => {
  const before = await roomCount();
  for (const [label, origin] of [["none", null], ["foreign", "https://evil.example"], ["null", "null"], ["suffix lookalike", `${ORIGIN}.evil.example`], ["other port", "http://localhost:3999"]] as const) {
    const r = await post("/api/rooms", { origin, body: { hostName: "Csrf" } });
    t.status(r, 403, `origin ${label} -> 403`);
    t.envelope(r, `origin ${label} envelope`);
    t.eq(r.setCookies.length, 0, `origin ${label}: no cookie issued`);
  }
  t.eq(await roomCount(), before, "no room created");
});

sc("C7", "create: oversized (>8 KB) and malformed bodies refused", async (t) => {
  const big = await post("/api/rooms", { rawBody: JSON.stringify({ hostName: "x", pad: "a".repeat(9000) }) });
  t.status(big, 413, ">8 KB body -> 413");
  t.envelope(big, "413 envelope");
  t.status(await post("/api/rooms", { rawBody: JSON.stringify({ hostName: "x", pad: "a".repeat(200_000) }) }), 413, "200 KB body -> 413");
  const bad = await post("/api/rooms", { rawBody: "{not json" });
  t.status(bad, 400, "malformed JSON -> 400");
  t.envelope(bad, "400 envelope");
  t.status(await post("/api/rooms", { rawBody: "[]" }), "4xx", "array body refused");
  t.status(await post("/api/rooms", { body: { hostName: "a".repeat(5000) } }), "4xx", "5000-char hostName refused");
});

sc("C8", "create: per-address rate limit returns 429 (default 20/h)", async (t) => {
  const ip = newIp();
  let limited: Res | undefined;
  for (let i = 0; i < 23 && !limited; i++) {
    const r = await post("/api/rooms", { ip, body: { hostName: `Rate${i}` } });
    if (r.status === 429) limited = r;
    else if (r.status !== 201) throw new Error(`unexpected ${r.status} ${r.text}`);
  }
  t.ok(limited, "a 429 arrives within 23 creates from one address (brief s6/s18: rate limit room creation)");
  if (limited) t.envelope(limited, "429 envelope");
});

// =====================================================================
// S  snapshot and isolation
// =====================================================================
sc("S1", "snapshot: no credential hashes, recovery codes or tokens anywhere", async (t) => {
  const room = await mkRoom();
  const g1 = await mkGuest(room, "Miguel");
  const g2 = await mkGuest(room, "Bea");
  const secrets = [room.host.tokenFor(room.id), g1.token, g2.token, room.hostRecovery, g1.recovery, g2.recovery];
  const hashes = (await sql`SELECT hash FROM credentials WHERE room_id = ${room.id} UNION ALL SELECT hash FROM recovery_codes WHERE room_id = ${room.id} UNION ALL SELECT token_hash AS hash FROM invites WHERE room_id = ${room.id}`).map((r) => r.hash as string);
  for (const [label, jar] of [["host", room.host], ["guest", g1.jar]] as const) {
    const s = await snap(room, jar);
    t.status(s, 200, `${label} snapshot`);
    const keys = noRoomKeys(s.json.data);
    t.ok(!keys.some((k) => /hash|recovery|token|secret|password|credential/i.test(k)), `${label}: no secret-looking keys (${[...new Set(keys)].join(",")})`);
    t.eq(secretsIn(s.text, [...secrets, ...hashes]), [], `${label}: no token, recovery code or stored hash in body`);
    t.eq(s.json.data.participants.length, 3, `${label}: 3 people listed`);
    for (const p of s.json.data.participants) t.ok(Object.keys(p).every((k) => ["activeSongs", "approval", "connected", "hasPhone", "id", "name", "role"].includes(k)), `person fields limited (${Object.keys(p)})`);
    t.ok(/no-store/.test(s.headers.get("cache-control") ?? ""), `${label}: no-store`);
  }
});

sc("S2", "snapshot: strangers get the same 404 for missing and real rooms (no enumeration)", async (t) => {
  const room = await mkRoom();
  const real = await snap(room);
  const ghost = await snap({ id: crypto.randomUUID() });
  const junk = await snap({ id: "not-a-uuid" });
  t.status(real, 404, "no cookie on a real room -> 404");
  t.status(ghost, 404, "unknown uuid -> 404");
  t.status(junk, 404, "non-uuid -> 404");
  t.eq(real.json, ghost.json, "identical body real vs missing room");
  t.eq(real.json, junk.json, "identical body real vs junk id");
  t.envelope(real, "404 envelope");
  const garbage = new Jar();
  garbage.cookies.set(`birit_r_${room.id}`, "x".repeat(43));
  t.status(await snap(room, garbage), 404, "random cookie value -> 404");
  const empty = new Jar();
  empty.cookies.set(`birit_r_${room.id}`, "");
  t.status(await snap(room, empty), 404, "empty cookie value -> 404");
});

sc("S3", "cross-room: room A credentials cannot read or act on room B", async (t) => {
  const A = await mkRoom(undefined, "Host A");
  const B = await mkRoom(undefined, "Host B");
  const gB = await mkGuest(B, "Guest B");
  const gA = await mkGuest(A, "Guest A");
  const swapped = new Jar();
  swapped.cookies.set(`birit_r_${B.id}`, A.host.tokenFor(A.id)!);
  t.status(await snap(B, swapped), 404, "A host token under B cookie name -> 404 on snapshot");
  t.status(await snap(B, A.host), 404, "A host jar sent to B URL -> 404");
  const swapGuest = new Jar();
  swapGuest.cookies.set(`birit_r_${B.id}`, gA.token);
  t.status(await snap(B, swapGuest), 404, "A guest token under B cookie name -> 404");
  const sse = await openSse("S3", B.id, swapped);
  t.eq(sse.status, 404, "events: A token on B -> 404");
  sse.close();
  t.status(await post(`/api/rooms/${B.id}/invite/regenerate`, { jar: swapped }), [403, 404], "regenerate B with A host token refused");
  t.eq((await snap(B, B.host)).json.data.room.code, B.code, "B code unchanged");
  t.status(await post(`/api/rooms/${B.id}/participants/${gB.pid}/remove`, { jar: swapped }), [403, 404], "remove B guest with A host token refused");
  t.eq((await snap(B, gB.jar)).status, 200, "B guest still in");
  t.status(await post(`/api/rooms/${A.id}/participants/${gB.pid}/remove`, { jar: A.host }), 404, "A host removing B's participant id via A URL -> 404");
  t.eq((await snap(B, gB.jar)).status, 200, "B guest untouched");
  t.status(await post(`/api/rooms/${A.id}/participants/${gB.pid}/approve`, { jar: A.host }), 404, "A host approving B's participant via A URL -> 404");
  t.status(await post(`/api/rooms/${B.id}/recover`, { body: { code: A.hostRecovery } }), 404, "A host recovery code on B -> 404");
  t.status(await post(`/api/rooms/${A.id}/recover`, { body: { code: gB.recovery } }), 404, "B guest recovery code on A -> 404");
  t.status(await post(`/api/rooms/${B.id}/join`, { body: { code: A.code, name: "Sneaky" } }), 404, "join B's id with A's code -> 404");
  t.eq(await peopleCount(B.id), 2, "B has only host + its guest");
});

sc("S4", "snapshot: revision increases by one per committed change (state versioning)", async (t) => {
  const room = await mkRoom();
  const r0 = (await snap(room, room.host)).json.data.room.revision;
  await mkGuest(room, "One");
  const r1 = (await snap(room, room.host)).json.data.room.revision;
  await mkGuest(room, "Two");
  const r2 = (await snap(room, room.host)).json.data.room.revision;
  t.ok(r1 === r0 + 1 && r2 === r1 + 1, `revision rises by 1 per join (${r0},${r1},${r2})`);
});

sc("S5", "expired room is gone (4xx, never 5xx) for existing credentials, joins and recovery", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Late");
  await sql`UPDATE rooms SET expires_at = now() - interval '1 minute' WHERE id = ${room.id}`;
  const s = await snap(room, g.jar);
  t.ok(s.status >= 400 && s.status < 500, `expired room snapshot is 4xx (got ${s.status})`);
  t.status(await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name: "TooLate" } }), 404, "join expired room -> 404");
  t.status(await post(`/api/rooms/${room.id}/recover`, { body: { code: g.recovery } }), "4xx", "recover in expired room refused");
});

// =====================================================================
// J  join
// =====================================================================
sc("J1", "join: GUEST cookie + recovery code; never HOST even if the body asks", async (t) => {
  const room = await mkRoom();
  const jar = new Jar();
  const r = await post(`/api/rooms/${room.id}/join`, { jar, body: { code: room.code, name: "Miguel", role: "HOST", approval: "APPROVED" } });
  t.status(r, 201, "join");
  t.eq(r.json?.data?.id, room.id, "data.id = room id");
  const rc = r.json?.data?.recoveryCode;
  t.ok(typeof rc === "string" && rc.length === 8 && CROCKFORD.test(rc), "recovery code 8 Crockford");
  t.eq(Object.keys(r.json?.data ?? {}).sort().join(), "id,recoveryCode", "body exposes only id + recoveryCode");
  const cookie = r.setCookies.find((c) => c.startsWith(`birit_r_${room.id}=`)) ?? "";
  t.ok(/HttpOnly/i.test(cookie) && /SameSite=lax/i.test(cookie), "cookie HttpOnly + SameSite=Lax");
  const s = await snap(room, jar);
  t.status(s, 200, "guest snapshot");
  t.eq(s.json.data.me.role, "GUEST", "me.role GUEST");
  t.eq(s.json.data.me.name, "Miguel", "me.name");
  t.eq(s.json.data.me.approval, "APPROVED", "approval APPROVED when approval is off");
  const host = (await snap(room, room.host)).json.data;
  t.ok(host.participants.some((p: Json) => p.name === "Miguel" && p.role === "GUEST"), "host sees the guest");
  t.ok(rc !== room.hostRecovery, "guest recovery code differs from host's");
  t.eq((await snap(room, jar)).json.data.me.participantId, s.json.data.me.participantId, "refresh retains identity (brief s21)");
});

sc("J2", "join: Unicode names accepted verbatim (ñ, Filipino, CJK, emoji incl. ZWJ, 30 code points)", async (t) => {
  const room = await mkRoom();
  const names = ["Niño Peñalosa", "Ángel dela Cruz-Santos", "Jhoanna \"Jho\" O'Brien", "李雷", "Maria 🎤", "👩‍🎤 Rocker", "Ñandú", "x".repeat(30), "🎤".repeat(30), "ñ".repeat(30)];
  for (const name of names) t.status(await post(`/api/rooms/${room.id}/join`, { jar: new Jar(), body: { code: room.code, name } }), 201, `accepted: ${name.slice(0, 12)}`);
  const list = (await snap(room, room.host)).json.data.participants.map((p: Json) => p.name);
  for (const name of names) t.ok(list.includes(name), `stored verbatim: ${name.slice(0, 12)}`);
  const spaced = await mkGuest(room, "  Ana   Marie  ");
  t.eq((await snap(room, spaced.jar)).json.data.me.name, "Ana Marie", "surrounding/inner whitespace collapsed");
});

sc("J3", "join: bidi overrides/isolates and zero-width chars stripped, not stored", async (t) => {
  const room = await mkRoom();
  const cases: [string, string][] = [
    ["Bo‮b", "Bob"],
    ["‪A‫n‬n‭a", "Anna"],
    ["⁦X⁧Y⁨Z⁩", "XYZ"],
    ["Z​ero", "Zero"],
    ["﻿Bom", "Bom"],
    ["Pa‍‌ge", "Pa‍‌ge"],
  ];
  for (const [input, expected] of cases) {
    const g = await mkGuest(room, input);
    t.eq((await snap(room, g.jar)).json.data.me.name, expected, `${JSON.stringify(input)} -> ${JSON.stringify(expected)} (ZWJ/ZWNJ are kept, plan #11)`);
  }
  t.status(await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name: "‮​﻿" } }), "4xx", "name made only of invisible chars refused (empty)");
  const stored = await sql`SELECT display_name FROM participants WHERE room_id = ${room.id}`;
  t.ok(stored.every((r) => !/[‪-‮⁦-⁩​﻿]/.test(r.display_name)), "no bidi/zero-width char in the database");
});

sc("J4", "join: NUL/control chars, empty, whitespace, 31 chars, oversize and non-strings refused", async (t) => {
  const room = await mkRoom();
  const before = await peopleCount(room.id);
  const bad: [string, unknown][] = [
    ["NUL", "A\u0000B"],
    ["BEL", "Al\u0007"],
    ["ESC", "\u001B[31mred"],
    ["DEL", "A\u007F"],
    ["NEL U+0085", "A\u0085B"],
    ["empty", ""],
    ["spaces", "    "],
    ["31 ascii", "a".repeat(31)],
    ["31 emoji", "🎤".repeat(31)],
    ["201 chars", "a".repeat(201)],
    ["number", 42],
    ["null", null],
    ["array", ["Bo"]],
  ];
  for (const [label, name] of bad) {
    const r = await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name } });
    t.status(r, "4xx", `${label} refused`);
    if (r.status >= 400 && r.status < 500) t.envelope(r, `${label} envelope`);
  }
  t.status(await post(`/api/rooms/${room.id}/join`, { body: { code: room.code } }), "4xx", "missing name refused");
  t.eq(await peopleCount(room.id), before, "no participant created by refused joins");
});

sc("J4b", "join: TAB/LF/CR inside a name collapse to one space (plan: 'NFKC + trim', salo collapses whitespace)", async (t) => {
  const room = await mkRoom();
  for (const [label, name] of [["TAB", "A\tB"], ["LF", "A\nB"], ["CR", "A\rB"]] as const) {
    const res = await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name } });
    t.status(res, 201, `${label} in name accepted`);
  }
  const names = (await snap(room, room.host)).json.data.participants.map((p: Json) => p.name);
  t.eq(names.filter((n: string) => n === "A B").length, 3, "stored as 'A B'");
});

sc("J5", "join: duplicate display names -> distinct participants, cookies and recovery codes", async (t) => {
  const room = await mkRoom();
  const a = await mkGuest(room, "Miguel");
  const b = await mkGuest(room, "Miguel");
  const migs = (await snap(room, room.host)).json.data.participants.filter((p: Json) => p.name === "Miguel");
  t.eq(migs.length, 2, "both Miguels listed");
  t.ok(migs[0].id !== migs[1].id, "distinct ids");
  t.ok(a.token !== b.token, "distinct cookies");
  t.ok(a.recovery !== b.recovery, "distinct recovery codes");
  const sa = (await snap(room, a.jar)).json.data.me.participantId;
  const sb = (await snap(room, b.jar)).json.data.me.participantId;
  t.ok(sa === a.pid && sb === b.pid && sa !== sb, "each cookie resolves to its own participant");
  t.status(await post(`/api/rooms/${room.id}/participants/${a.pid}/remove`, { jar: b.jar }), 403, "Miguel #2 cannot remove Miguel #1");
  t.eq((await snap(room, a.jar)).status, 200, "Miguel #1 still in");
  const twin = await mkGuest(room, "Host Ana");
  t.eq((await snap(room, twin.jar)).json.data.me.role, "GUEST", "guest named like the host is a GUEST");
});

sc("J6", "join: bad / foreign / malformed code and room id -> 404, nothing created", async (t) => {
  const A = await mkRoom();
  const B = await mkRoom();
  const before = await count(sql`SELECT count(*)::int AS n FROM participants`);
  const wrong = A.code === "ZZZZZZ" ? "YYYYYY" : "ZZZZZZ";
  const cases: [string, string, string][] = [
    ["wrong code", A.id, wrong],
    ["other room's code", A.id, B.code],
    ["short code", A.id, "ABC"],
    ["empty code", A.id, ""],
    ["non-uuid room", "nope", A.code],
    ["unknown room", crypto.randomUUID(), A.code],
    ["SQL-ish code", A.id, "' OR 1=1 --"],
  ];
  for (const [label, id, code] of cases) {
    const r = await post(`/api/rooms/${id}/join`, { body: { code, name: "Guest" } });
    t.status(r, 404, `${label} -> 404`);
    t.envelope(r, `${label} envelope`);
    t.eq(r.setCookies.length, 0, `${label}: no cookie`);
  }
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants`), before, "no participant created");
  t.status(await post(`/api/rooms/${A.id}/join`, { jar: new Jar(), body: { code: A.code.toLowerCase(), name: "Lower" } }), 201, "lowercase code typed by hand still works");
});

sc("J7", "join: missing/foreign Origin, oversized body, missing key, bad JSON refused", async (t) => {
  const room = await mkRoom();
  const before = await peopleCount(room.id);
  for (const origin of [null, "https://evil.example", "null"]) {
    const r = await post(`/api/rooms/${room.id}/join`, { origin, body: { code: room.code, name: "Csrf" } });
    t.status(r, 403, `origin ${origin} -> 403`);
    t.envelope(r, `origin ${origin} envelope`);
  }
  t.status(await post(`/api/rooms/${room.id}/join`, { rawBody: JSON.stringify({ code: room.code, name: "Big", pad: "a".repeat(9000) }) }), 413, "oversized -> 413");
  t.status(await post(`/api/rooms/${room.id}/join`, { idem: null, body: { code: room.code, name: "NoKey" } }), "4xx", "missing Idempotency-Key refused");
  t.status(await post(`/api/rooms/${room.id}/join`, { rawBody: "{oops" }), 400, "bad JSON -> 400");
  t.eq(await peopleCount(room.id), before, "no participant created");
});

sc("J8", "join: Idempotency-Key replay returns the same participant; one row only", async (t) => {
  const room = await mkRoom();
  const ip = newIp();
  const k = key();
  const a = await post(`/api/rooms/${room.id}/join`, { jar: new Jar(), ip, idem: k, body: { code: room.code, name: "Retry" } });
  const jar2 = new Jar();
  const b = await post(`/api/rooms/${room.id}/join`, { jar: jar2, ip, idem: k, body: { code: room.code, name: "Retry" } });
  t.status(a, 201, "first");
  t.status(b, [200, 201], "replay");
  t.eq(b.json?.data?.recoveryCode, a.json?.data?.recoveryCode, "same recovery code");
  t.status(await snap(room, jar2), 200, "replayed cookie works");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND display_name = 'Retry'`), 1, "exactly one participant");
});

sc("J9", "join: locked -> 403 ROOM_LOCKED, closed -> 409 ROOM_CLOSED; unlock restores; members still read", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Inside");
  const n0 = await peopleCount(room.id);
  await sql`UPDATE rooms SET status = 'LOCKED' WHERE id = ${room.id}`;
  const l = await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name: "Outsider" } });
  t.status(l, 403, "locked -> 403");
  t.eq(l.json?.error?.code, "ROOM_LOCKED", "code ROOM_LOCKED");
  t.envelope(l, "locked envelope");
  t.eq(l.setCookies.length, 0, "locked: no cookie");
  const s = await snap(room, g.jar);
  t.status(s, 200, "existing guest still reads a locked room");
  t.eq(s.json?.data?.room?.status, "LOCKED", "status LOCKED visible");
  await sql`UPDATE rooms SET status = 'CLOSED' WHERE id = ${room.id}`;
  const c = await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name: "Outsider" } });
  t.status(c, 409, "closed -> 409");
  t.eq(c.json?.error?.code, "ROOM_CLOSED", "code ROOM_CLOSED");
  t.eq(await peopleCount(room.id), n0, "no participant created while locked/closed");
  await sql`UPDATE rooms SET status = 'OPEN' WHERE id = ${room.id}`;
  t.status(await post(`/api/rooms/${room.id}/join`, { jar: new Jar(), body: { code: room.code, name: "Welcome" } }), 201, "reopened -> join works");
});

sc("J10", "join: 60 joins from one address to one room all succeed (plan #10: ceiling >= 60 / 10 min)", async (t) => {
  const room = await mkRoom();
  const ip = newIp();
  let failed = 0;
  let lastBad = "";
  for (let i = 0; i < 60; i++) {
    const r = await post(`/api/rooms/${room.id}/join`, { jar: new Jar(), ip, body: { code: room.code, name: `Party ${i}` } });
    if (r.status !== 201) {
      failed++;
      lastBad = `${r.status} ${r.text.slice(0, 80)}`;
    }
  }
  t.eq(failed, 0, `all 60 joins accepted (${lastBad})`);
});

sc("J11", "join: room cap of 200 people (slice-1 build notes)", async (t) => {
  const room = await mkRoom();
  await sql`INSERT INTO participants (room_id, display_name, role) SELECT ${room.id}, 'Filler ' || g, 'GUEST' FROM generate_series(1, 198) g`;
  t.status(await post(`/api/rooms/${room.id}/join`, { jar: new Jar(), body: { code: room.code, name: "Number200" } }), 201, "200th person (host + 198 + 1) admitted");
  const full = await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name: "Number201" } });
  t.status(full, "4xx", "201st refused");
  t.eq(full.json?.error?.code, "ROOM_FULL", "code ROOM_FULL");
});

sc("J12", "join: 10 concurrent joins -> 10 distinct participants, gap-free revisions", async (t) => {
  const room = await mkRoom();
  const r0 = (await snap(room, room.host)).json.data.room.revision;
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => post(`/api/rooms/${room.id}/join`, { jar: new Jar(), body: { code: room.code, name: `Racer ${i}` } })));
  t.eq(results.filter((r) => r.status === 201).length, 10, "all 10 succeed");
  const s = (await snap(room, room.host)).json.data;
  t.eq(new Set(s.participants.map((p: Json) => p.id)).size, 11, "11 distinct people");
  t.eq(s.room.revision, r0 + 10, "revision advanced by exactly 10");
});

// =====================================================================
// A  approval mode
// =====================================================================
sc("A1", "approval mode: joined guest is PENDING and sees no participant list; host sees pending", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const pat = await mkGuest(room, "Pending Pat");
  const s = await snap(room, pat.jar);
  t.status(s, 200, "pending guest snapshot");
  t.eq(s.json.data.me.approval, "PENDING", "me.approval PENDING");
  t.eq(s.json.data.participants, [], "no participant list for a waiting guest (plan States: pending-approval)");
  t.eq(s.json.data.presence, 0, "no presence count");
  const h = (await snap(room, room.host)).json.data;
  t.eq(h.participants.find((p: Json) => p.id === pat.pid)?.approval, "PENDING", "host sees Pat as PENDING");
  t.eq(h.room.settings.guestApproval, true, "setting visible");
});

sc("A2", "approval: host approve -> APPROVED and guest sees the list; repeat approve changes nothing", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const g = await mkGuest(room, "Waiting Wen");
  const r0 = (await snap(room, room.host)).json.data.room.revision;
  t.status(await post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host }), 200, "approve");
  const s = (await snap(room, g.jar)).json.data;
  t.eq(s.me.approval, "APPROVED", "guest now APPROVED");
  t.ok(s.participants.length >= 2, "guest now sees the participants");
  const r1 = (await snap(room, room.host)).json.data.room.revision;
  t.eq(r1, r0 + 1, "one revision for the approval");
  t.status(await post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host }), 200, "approve again (new key)");
  t.eq((await snap(room, room.host)).json.data.room.revision, r1, "no extra revision for approving an approved guest");
  const k = key();
  t.status(await post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host, idem: k }), 200, "same key first");
  t.status(await post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host, idem: k }), 200, "same key replay");
});

sc("A3", "approval: guests (pending or approved) cannot approve; pending cannot self-approve", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const insider = await mkGuest(room, "Insider");
  await post(`/api/rooms/${room.id}/participants/${insider.pid}/approve`, { jar: room.host });
  const waiter = await mkGuest(room, "Waiter");
  const other = await mkGuest(room, "Other");
  const byInsider = await post(`/api/rooms/${room.id}/participants/${waiter.pid}/approve`, { jar: insider.jar });
  t.status(byInsider, 403, "approved guest cannot approve");
  t.eq(byInsider.json?.error?.code, "FORBIDDEN", "code FORBIDDEN");
  t.envelope(byInsider, "403 envelope");
  t.status(await post(`/api/rooms/${room.id}/participants/${waiter.pid}/approve`, { jar: waiter.jar }), 403, "pending guest cannot self-approve");
  t.status(await post(`/api/rooms/${room.id}/participants/${waiter.pid}/approve`, { jar: other.jar }), 403, "another pending guest cannot approve");
  t.eq((await one(sql`SELECT approval FROM participants WHERE id = ${waiter.pid}`)).approval, "PENDING", "Waiter still PENDING in the database");
  t.status(await post(`/api/rooms/${room.id}/participants/${waiter.pid}/approve`, {}), 404, "no cookie -> 404 (same as unknown room)");
  const peek = (await snap(room, insider.jar)).json.data.participants;
  t.ok(!peek.some((p: Json) => p.id === waiter.pid), "approved guests do not see people still waiting");
});

sc("A4", "approve/remove: unknown, malformed and host pids; Origin and key rules", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const hostPid = (await snap(room, room.host)).json.data.me.participantId;
  for (const op of ["approve", "remove"]) {
    const unknown = await post(`/api/rooms/${room.id}/participants/${crypto.randomUUID()}/${op}`, { jar: room.host });
    t.status(unknown, 404, `${op} unknown pid -> 404`);
    t.envelope(unknown, `${op} unknown envelope`);
    t.status(await post(`/api/rooms/${room.id}/participants/not-a-uuid/${op}`, { jar: room.host }), 404, `${op} malformed pid -> 404`);
    t.status(await post(`/api/rooms/${room.id}/participants/${hostPid}/${op}`, { jar: room.host }), [403, 404], `${op} the host -> refused`);
  }
  t.eq((await snap(room, room.host)).status, 200, "host still works");
  t.status(await post(`/api/rooms/${room.id}/participants/${hostPid}/approve`, { jar: room.host, origin: null }), 403, "approve without Origin -> 403");
  t.status(await post(`/api/rooms/${room.id}/participants/${crypto.randomUUID()}/approve`, { jar: room.host, idem: null }), "4xx", "approve without Idempotency-Key refused");
});

sc("A5", "approval: recovery keeps a pending guest PENDING (cannot bypass approval)", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const g = await mkGuest(room, "Sneaky");
  const jar = new Jar();
  t.status(await post(`/api/rooms/${room.id}/recover`, { jar, body: { code: g.recovery } }), 200, "recover");
  const s = (await snap(room, jar)).json.data;
  t.eq(s.me.approval, "PENDING", "still PENDING after recovery");
  t.eq(s.participants, [], "still no list");
});

sc("A6", "approval: waiting guest's stream gets participant.approved (15 s race), no secrets", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const g = await mkGuest(room, "Streamy");
  const sse = await openSse("A6", room.id, g.jar);
  t.eq(sse.status, 200, "pending guest may open the stream (to learn the verdict)");
  const ev = await raced(sse.waitFor("participant.approved", isType("participant.approved")), () => post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host }));
  t.eq(ev.json.payload.participantId, g.pid, "event names the approved participant");
  t.eq(secretsIn(JSON.stringify(sse.frames), [g.token, g.recovery, room.hostRecovery, room.host.tokenFor(room.id)]), [], "no secrets in frames");
  sse.close();
});

// =====================================================================
// R  remove
// =====================================================================
sc("R1", "remove: host removes guest; cookie, recovery code and stale rejoin are dead", async (t) => {
  const room = await mkRoom();
  const keep = await mkGuest(room, "Keeper");
  const g = await mkGuest(room, "Miguel");
  t.status(await post(`/api/rooms/${room.id}/participants/${g.pid}/remove`, { jar: room.host }), 200, "remove");
  const s = await snap(room, g.jar);
  t.status(s, [401, 403, 404], "removed guest's cookie rejected on snapshot");
  t.eq(s.json?.error?.code, "REMOVED", "error code REMOVED (lets their screen say so)");
  t.envelope(s, "removed envelope");
  const stale = g.jar.clone();
  t.status(await post(`/api/rooms/${room.id}/join`, { jar: stale, body: { code: room.code, name: "Miguel" } }), 201, "removed guest may join afresh with the code (spec silent)");
  const again = (await snap(room, stale)).json?.data?.me?.participantId;
  t.ok(again && again !== g.pid, "stale-cookie rejoin yields a NEW participant id, not the removed one");
  const old = new Jar();
  old.cookies.set(`birit_r_${room.id}`, g.token);
  t.status(await snap(room, old), [401, 403, 404], "the removed credential stays dead after the rejoin");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: old }), [401, 403, 404], "removed cookie cannot act");
  t.status(await post(`/api/rooms/${room.id}/recover`, { body: { code: g.recovery } }), 404, "removed guest's recovery code is dead");
  const list = (await snap(room, room.host)).json.data.participants;
  t.ok(!list.some((p: Json) => p.id === g.pid), "removed guest no longer listed");
  t.ok(list.some((p: Json) => p.id === keep.pid), "other guest untouched");
  t.eq((await snap(room, keep.jar)).status, 200, "other guest still reads");
  t.ok((await one(sql`SELECT removed_at FROM participants WHERE id = ${g.pid}`)).removed_at, "removed_at set (row kept)");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM credentials WHERE participant_id = ${g.pid} AND revoked_at IS NULL`), 0, "all credentials revoked");
});

sc("R2", "remove: guests cannot remove anyone; same-key replay; repeat removal is 4xx; foreign Origin refused", async (t) => {
  const room = await mkRoom();
  const a = await mkGuest(room, "A");
  const b = await mkGuest(room, "B");
  const x = await post(`/api/rooms/${room.id}/participants/${b.pid}/remove`, { jar: a.jar });
  t.status(x, 403, "guest removing guest -> 403");
  t.eq(x.json?.error?.code, "FORBIDDEN", "FORBIDDEN");
  t.status(await post(`/api/rooms/${room.id}/participants/${a.pid}/remove`, { jar: a.jar }), 403, "guest removing themself -> 403 (host-only)");
  const hostPid = (await snap(room, room.host)).json.data.me.participantId;
  t.status(await post(`/api/rooms/${room.id}/participants/${hostPid}/remove`, { jar: a.jar }), 403, "guest removing host -> 403");
  t.eq((await snap(room, b.jar)).status, 200, "B still in");
  t.eq((await snap(room, a.jar)).status, 200, "A still in");
  const k = key();
  t.status(await post(`/api/rooms/${room.id}/participants/${b.pid}/remove`, { jar: room.host, idem: k }), 200, "remove");
  t.status(await post(`/api/rooms/${room.id}/participants/${b.pid}/remove`, { jar: room.host, idem: k }), 200, "same-key replay");
  const rev = (await snap(room, room.host)).json.data.room.revision;
  t.status(await post(`/api/rooms/${room.id}/participants/${b.pid}/remove`, { jar: room.host }), "4xx", "removing an already-removed person is a 4xx, not 5xx");
  t.eq((await snap(room, room.host)).json.data.room.revision, rev, "no extra revision");
  t.status(await post(`/api/rooms/${room.id}/participants/${a.pid}/remove`, { jar: room.host, origin: "https://evil.example" }), 403, "foreign origin -> 403");
  t.eq((await snap(room, a.jar)).status, 200, "A survived the CSRF attempt");
});

sc("R3", "remove: removed guest's open stream gets session.revoked and closes (15 s race); reconnect refused", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Doomed");
  const sse = await openSse("R3", room.id, g.jar);
  t.eq(sse.status, 200, "guest stream opens");
  const ev = await raced(sse.waitFor("session.revoked", (f) => f.event === "session.revoked"), () => post(`/api/rooms/${room.id}/participants/${g.pid}/remove`, { jar: room.host }));
  t.ok(ev, "session.revoked delivered");
  await new Promise((r) => setTimeout(r, 300));
  t.ok(sse.ended, "stream closed after revoke");
  const re = await openSse("R3", room.id, g.jar);
  t.ok([401, 403, 404].includes(re.status), `reconnect with the removed cookie refused (got ${re.status})`);
  re.close();
  sse.close();
});

// =====================================================================
// G  regenerate invite
// =====================================================================
sc("G1", "regenerate: host rotates code + token; old code dead, new works; guests keep cookies", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Stays");
  const r = await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host });
  t.status(r, 200, "regenerate");
  const code = r.json?.data?.code;
  t.ok(typeof code === "string" && code.length === 6 && CROCKFORD.test(code) && code !== room.code, `new 6-char code differs (${code} vs ${room.code})`);
  t.eq((await snap(room, room.host)).json.data.room.code, code, "host snapshot shows new code");
  const old = await post(`/api/rooms/${room.id}/join`, { body: { code: room.code, name: "OldLink" } });
  t.status(old, 404, "old code stops resolving (404)");
  t.envelope(old, "old-code envelope");
  t.status(await post(`/api/rooms/${room.id}/join`, { jar: new Jar(), body: { code, name: "NewLink" } }), 201, "new code joins");
  const s = await snap(room, g.jar);
  t.status(s, 200, "existing guest still reads the snapshot");
  t.eq(s.json.data.me.participantId, g.pid, "same identity");
  t.eq(s.json.data.me.role, "GUEST", "still GUEST");
  const inv = await liveInvites(room.id);
  t.eq([inv.live, inv.total], [1, 2], "invite token rotated: 1 live, old one revoked (D9)");
  t.status(await post(`/api/rooms/${room.id}/recover`, { body: { code: g.recovery } }), 200, "guest's recovery code survives regenerate");
});

sc("G2", "regenerate: guests / pending / strangers / foreign host refused, code unchanged", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const other = await mkRoom();
  const guest = await mkGuest(room, "Approved");
  await post(`/api/rooms/${room.id}/participants/${guest.pid}/approve`, { jar: room.host });
  const waiter = await mkGuest(room, "Waiter");
  const g = await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: guest.jar });
  t.status(g, 403, "guest -> 403");
  t.eq(g.json?.error?.code, "FORBIDDEN", "FORBIDDEN");
  t.envelope(g, "403 envelope");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: waiter.jar }), 403, "pending guest -> 403");
  const stranger = await post(`/api/rooms/${room.id}/invite/regenerate`, {});
  const ghost = await post(`/api/rooms/${crypto.randomUUID()}/invite/regenerate`, {});
  t.status(stranger, 404, "no cookie -> 404");
  t.eq(stranger.json, ghost.json, "stranger sees the same as for a missing room");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: other.host }), [403, 404], "other room's host -> refused");
  t.eq((await snap(room, room.host)).json.data.room.code, room.code, "code unchanged after all refusals");
  t.eq((await liveInvites(room.id)).total, 1, "no extra invite token minted");
});

sc("G3", "regenerate: Origin/key rules; same key replays (one rotation); new key rotates again", async (t) => {
  const room = await mkRoom();
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host, origin: null }), 403, "no Origin -> 403");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host, origin: "https://evil.example" }), 403, "foreign Origin -> 403");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host, idem: null }), "4xx", "no Idempotency-Key refused");
  t.eq((await snap(room, room.host)).json.data.room.code, room.code, "code unchanged by refusals");
  const k = key();
  const a = await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host, idem: k });
  const b = await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host, idem: k });
  t.eq(b.json?.data?.code, a.json?.data?.code, "replay returns the same code");
  t.eq((await snap(room, room.host)).json.data.room.code, a.json?.data?.code, "room has that code (one rotation)");
  const c = await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host });
  t.ok(c.json?.data?.code && c.json.data.code !== a.json.data.code, "fresh key rotates again");
  t.eq((await liveInvites(room.id)).live, 1, "always exactly one live invite token");
});

sc("G4", "regenerate: 5 concurrent rotations leave one consistent code and one live token", async (t) => {
  const room = await mkRoom();
  const res = await Promise.all(Array.from({ length: 5 }, () => post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host })));
  t.eq(res.filter((r) => r.status === 200).length, 5, "all 5 succeed");
  const codes = res.map((r) => r.json?.data?.code);
  t.eq(new Set(codes).size, 5, "five different codes");
  const final = (await snap(room, room.host)).json.data.room.code;
  t.ok(codes.includes(final), "final code is one that was issued");
  const inv = await liveInvites(room.id);
  t.eq([inv.live, inv.total], [1, 6], "one live token, 5 revoked");
  const stale = await Promise.all(codes.filter((c) => c !== final).map((c) => post(`/api/rooms/${room.id}/join`, { body: { code: c, name: "Stale" } })));
  t.ok(stale.every((r) => r.status === 404), "every superseded code is dead");
});

// =====================================================================
// V  recovery
// =====================================================================
sc("V1", "recover (guest): same identity, new cookie, old cookie revoked, code rotates, old code dead", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Miguel");
  const before = (await snap(room, room.host)).json.data.participants.length;
  const jar = new Jar();
  const r = await post(`/api/rooms/${room.id}/recover`, { jar, body: { code: g.recovery } });
  t.status(r, 200, "recover");
  t.eq(r.json?.data?.id, room.id, "data.id");
  t.eq(r.json?.data?.role, "GUEST", "role GUEST");
  const next = r.json?.data?.recoveryCode;
  t.ok(typeof next === "string" && next.length === 8 && CROCKFORD.test(next) && next !== g.recovery, "fresh 8-char recovery code");
  t.ok(/HttpOnly/i.test(r.setCookies.find((c) => c.startsWith(`birit_r_${room.id}=`)) ?? ""), "new cookie HttpOnly");
  t.ok(jar.tokenFor(room.id) && jar.tokenFor(room.id) !== g.token, "cookie value changed (no session fixation)");
  const s = await snap(room, jar);
  t.status(s, 200, "new cookie works");
  t.eq(s.json.data.me.participantId, g.pid, "same participant id restored");
  t.eq(s.json.data.me.name, "Miguel", "same name");
  t.eq((await snap(room, room.host)).json.data.participants.length, before, "no extra participant created");
  t.status(await snap(room, g.jar), [401, 403, 404], "old cookie revoked");
  const reuse = await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: g.recovery } });
  t.status(reuse, 404, "old recovery code no longer works");
  t.eq(reuse.json?.error?.code, "RECOVERY_INVALID", "RECOVERY_INVALID");
  t.envelope(reuse, "invalid envelope");
  t.eq(reuse.setCookies.length, 0, "no cookie on failure");
  t.status(await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: next } }), 200, "rotated code works once");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM credentials WHERE participant_id = ${g.pid} AND revoked_at IS NULL`), 1, "exactly one live credential for the guest");
});

sc("V2", "recover: a guest code never yields HOST; recovered guest cannot regenerate/remove", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "NotHost");
  const jar = new Jar();
  const r = await post(`/api/rooms/${room.id}/recover`, { jar, body: { code: g.recovery } });
  t.eq(r.json?.data?.role, "GUEST", "response role GUEST");
  t.eq((await snap(room, jar)).json.data.me.role, "GUEST", "snapshot role GUEST");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar }), 403, "recovered guest cannot regenerate");
  const hostPid = (await snap(room, room.host)).json.data.me.participantId;
  t.status(await post(`/api/rooms/${room.id}/participants/${hostPid}/remove`, { jar }), 403, "recovered guest cannot remove");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'HOST'`), 1, "still exactly one HOST");
});

sc("V3", "recover (host): host code restores HOST, revokes old host cookie, rotates; never visible to guests", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Guest");
  const jar = new Jar();
  const r = await post(`/api/rooms/${room.id}/recover`, { jar, body: { code: room.hostRecovery } });
  t.status(r, 200, "recover host");
  t.eq(r.json?.data?.role, "HOST", "role HOST");
  t.eq((await snap(room, jar)).json.data.me.role, "HOST", "snapshot HOST");
  t.status(await post(`/api/rooms/${room.id}/invite/regenerate`, { jar }), 200, "recovered host can regenerate");
  t.status(await snap(room, room.host), [401, 403, 404], "old host cookie revoked");
  t.status(await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: room.hostRecovery } }), 404, "used host code dead");
  const chain = await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: r.json.data.recoveryCode } });
  t.eq(chain.json?.data?.role, "HOST", "rotated host code gives HOST again");
  const guestSees = JSON.stringify((await snap(room, g.jar)).json);
  t.eq(secretsIn(guestSees, [room.hostRecovery, r.json.data.recoveryCode, chain.json?.data?.recoveryCode]), [], "guests never see a host recovery code");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM participants WHERE room_id = ${room.id} AND role = 'HOST'`), 1, "one HOST row");
});

sc("V4", "recover: wrong/short/empty/odd codes -> 404 RECOVERY_INVALID, session untouched; grouped lowercase accepted", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Typo");
  const wrong = g.recovery === "ZZZZZZZZ" ? "YYYYYYYY" : "ZZZZZZZZ";
  for (const [label, code] of [["wrong", wrong], ["short", "ABC"], ["empty", ""], ["join-code length", room.code], ["injection", "' OR 1=1 --"], ["unicode", "ÑÑÑÑÑÑÑÑ"]] as const) {
    const r = await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code } });
    t.status(r, 404, `${label} -> 404`);
    t.eq(r.json?.error?.code, "RECOVERY_INVALID", `${label}: RECOVERY_INVALID`);
    t.eq(r.setCookies.length, 0, `${label}: no cookie`);
  }
  t.status(await post(`/api/rooms/${room.id}/recover`, { body: { code: 123 } }), "4xx", "numeric code refused");
  t.status(await post(`/api/rooms/${room.id}/recover`, { body: {} }), "4xx", "missing code refused");
  t.status(await post(`/api/rooms/nope/recover`, { body: { code: g.recovery } }), 404, "non-uuid room -> 404");
  t.status(await post(`/api/rooms/${crypto.randomUUID()}/recover`, { body: { code: g.recovery } }), 404, "unknown room -> 404");
  t.eq((await snap(room, g.jar)).status, 200, "original cookie untouched by failed attempts");
  const dashed = `${g.recovery.slice(0, 4)}-${g.recovery.slice(4)}`.toLowerCase();
  t.status(await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: dashed } }), 200, `display format "${dashed}" accepted (plan: shown grouped as K7P2-QX9M)`);
});

sc("V5", "recover: missing/foreign Origin refused without burning the code; oversized body refused", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Csrf");
  for (const origin of [null, "https://evil.example"]) {
    const r = await post(`/api/rooms/${room.id}/recover`, { origin, body: { code: g.recovery } });
    t.status(r, 403, `origin ${origin} -> 403`);
    t.eq(r.setCookies.length, 0, "no cookie set");
  }
  t.status(await post(`/api/rooms/${room.id}/recover`, { rawBody: JSON.stringify({ code: g.recovery, pad: "a".repeat(9000) }) }), 413, "oversized -> 413");
  t.status(await post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: g.recovery } }), 200, "code was not burned by the refused attempts");
});

sc("V6", "recover: 8 parallel redemptions of one code -> exactly one wins, one live credential", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Racer");
  const res = await Promise.all(Array.from({ length: 8 }, () => post(`/api/rooms/${room.id}/recover`, { jar: new Jar(), body: { code: g.recovery } })));
  t.eq(res.filter((r) => r.status === 200).length, 1, `exactly one 200 (statuses ${res.map((r) => r.status).join(",")})`);
  t.ok(res.filter((r) => r.status !== 200).every((r) => r.status === 404), "losers get 404");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM credentials WHERE participant_id = ${g.pid} AND revoked_at IS NULL`), 1, "one live credential");
  t.eq(await count(sql`SELECT count(*)::int AS n FROM recovery_codes WHERE participant_id = ${g.pid} AND used_at IS NULL`), 1, "one unused recovery code");
});

sc("V7", "recover: wrong-code attempts are rate-limited per address (plan #7: 10/h)", async (t) => {
  const room = await mkRoom();
  const ip = newIp();
  let limited = 0;
  let first = 0;
  for (let i = 1; i <= 14; i++) {
    const r = await post(`/api/rooms/${room.id}/recover`, { ip, body: { code: `ABCDEFG${i % 10}` } });
    if (r.status === 429) {
      limited++;
      first ||= i;
      t.envelope(r, "429 envelope");
    } else t.eq(r.status, 404, `attempt ${i} wrong code -> 404`);
  }
  t.ok(limited > 0, "429 appears within 14 attempts from one address");
  t.ok(first === 0 || first <= 12, `limit kicks in around 10 (first 429 at attempt ${first})`);
});

sc("V8", "recover: same-name impersonation impossible (name/id in body never grants identity)", async (t) => {
  const room = await mkRoom();
  const miguel1 = await mkGuest(room, "Miguel");
  const miguel2 = await mkGuest(room, "Miguel");
  const jar = new Jar();
  t.status(await post(`/api/rooms/${room.id}/recover`, { jar, body: { code: miguel2.recovery, name: "Miguel", participantId: miguel1.pid } }), 200, "recover as Miguel #2");
  t.eq((await snap(room, jar)).json.data.me.participantId, miguel2.pid, "recovered identity is #2, not #1 (extra body fields ignored)");
  t.eq((await snap(room, miguel1.jar)).json.data.me.participantId, miguel1.pid, "#1 untouched");
});

// =====================================================================
// M  cross-cutting security / storage
// =====================================================================
sc("M1", "session fixation: attacker-planted cookie is never adopted; every issue mints a fresh token", async (t) => {
  const room = await mkRoom();
  const planted = "ATTACKERPLANTEDCOOKIEVALUE000000000000000000000";
  const jar = new Jar();
  jar.cookies.set(`birit_r_${room.id}`, planted);
  t.status(await post(`/api/rooms/${room.id}/join`, { jar, body: { code: room.code, name: "Victim" } }), 201, "join");
  t.ok(jar.tokenFor(room.id) !== planted, "server replaced the planted cookie with a fresh token");
  const attacker = new Jar();
  attacker.cookies.set(`birit_r_${room.id}`, planted);
  t.status(await snap(room, attacker), 404, "planted value is not a credential");
  const tokens = new Set<string>();
  for (let i = 0; i < 5; i++) tokens.add((await mkGuest(room, `T${i}`)).token);
  t.eq(tokens.size, 5, "5 joins -> 5 distinct tokens");
  t.ok([...tokens].every((x) => x.length >= 32), "tokens >= 32 chars");
});

sc("M2", "storage: only digests of credentials/recovery codes/invites; no raw secret anywhere in the rows", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Hashy");
  const secrets = [room.host.tokenFor(room.id)!, g.token, room.hostRecovery, g.recovery];
  const rows = await sql`SELECT hash FROM credentials WHERE room_id = ${room.id} UNION ALL SELECT hash FROM recovery_codes WHERE room_id = ${room.id} UNION ALL SELECT token_hash AS hash FROM invites WHERE room_id = ${room.id}`;
  t.ok(rows.length >= 5, "rows exist");
  t.eq(secretsIn(rows.map((r) => r.hash).join(" "), secrets), [], "no raw token/code stored");
  t.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.hash)), "stored values are 64-hex digests");
  const dump = JSON.stringify(await sql`SELECT * FROM participants WHERE room_id = ${room.id}`) + JSON.stringify(await sql`SELECT * FROM room_events WHERE room_id = ${room.id}`) + JSON.stringify(await sql`SELECT * FROM rooms WHERE id = ${room.id}`);
  t.eq(secretsIn(dump, secrets), [], "no raw secret in participants/events/rooms rows");
});

sc("M3", "removed participants lose every privilege (brief s21 permissions)", async (t) => {
  const room = await mkRoom({ guestApproval: true });
  const g = await mkGuest(room, "Banned");
  await post(`/api/rooms/${room.id}/participants/${g.pid}/approve`, { jar: room.host });
  const target = await mkGuest(room, "Target");
  await post(`/api/rooms/${room.id}/participants/${g.pid}/remove`, { jar: room.host });
  const attempts: [string, () => Promise<Res>][] = [
    ["snapshot", () => snap(room, g.jar)],
    ["approve", () => post(`/api/rooms/${room.id}/participants/${target.pid}/approve`, { jar: g.jar })],
    ["remove", () => post(`/api/rooms/${room.id}/participants/${target.pid}/remove`, { jar: g.jar })],
    ["regenerate", () => post(`/api/rooms/${room.id}/invite/regenerate`, { jar: g.jar })],
  ];
  for (const [label, run] of attempts) {
    const r = await run();
    t.ok([401, 403, 404].includes(r.status), `${label} with removed cookie refused (got ${r.status})`);
  }
  t.eq((await one(sql`SELECT approval FROM participants WHERE id = ${target.pid}`)).approval, "PENDING", "target untouched");
});

// =====================================================================
// E  events (SSE)
// =====================================================================
sc("E1", "events: stranger/foreign/no cookie -> 404; member -> 200 text/event-stream", async (t) => {
  const A = await mkRoom();
  const B = await mkRoom();
  for (const [label, id, jar] of [["no cookie", A.id, undefined], ["other room's host", A.id, B.host], ["unknown room", crypto.randomUUID(), A.host], ["non-uuid room", "nope", A.host]] as const) {
    const s = await openSse("E1", id, jar);
    t.eq(s.status, 404, `${label} -> 404`);
    s.close();
  }
  const res = await fetch(`${BASE}/api/rooms/${A.id}/events`, { headers: { Cookie: A.host.header()!, "X-Forwarded-For": newIp() }, signal: AbortSignal.timeout(10_000) });
  t.eq(res.status, 200, "member -> 200");
  t.ok(/text\/event-stream/.test(res.headers.get("content-type") ?? ""), "content-type text/event-stream");
  t.ok(/no-cache/.test(res.headers.get("cache-control") ?? ""), "Cache-Control no-cache");
  await res.body?.cancel();
});

sc("E2", "events: a join is delivered live to the host and to other guests (15 s race)", async (t) => {
  const room = await mkRoom();
  const watcher = await mkGuest(room, "Watcher");
  const hostSse = await openSse("E2", room.id, room.host);
  const guestSse = await openSse("E2", room.id, watcher.jar);
  const rev0 = (await snap(room, room.host)).json.data.room.revision;
  const hostWait = hostSse.waitFor("host: participant.joined", isType("participant.joined"));
  const guestWait = guestSse.waitFor("guest: participant.joined", isType("participant.joined"));
  let newcomer: Guest | undefined;
  const [hostEv, guestEv] = await raced(Promise.all([hostWait, guestWait]), async () => {
    newcomer = await mkGuest(room, "Newcomer");
  });
  t.eq(hostEv.json.payload.participantId, newcomer?.pid, "host event names the new participant");
  t.eq(guestEv.json.payload.participantId, newcomer?.pid, "guest event names the new participant");
  t.eq(hostEv.json.revision, rev0 + 1, "event revision = previous revision + 1");
  t.eq(hostEv.id, String(rev0 + 1), "SSE id = revision");
  t.eq(secretsIn(JSON.stringify([hostSse.frames, guestSse.frames]), [watcher.token, watcher.recovery, newcomer?.token, newcomer?.recovery, room.hostRecovery, room.host.tokenFor(room.id)]), [], "no secrets in any frame");
  hostSse.close();
  guestSse.close();
});

sc("E3", "events: ?after=<rev> replays missed events from the durable log; nothing re-sent when caught up", async (t) => {
  const room = await mkRoom();
  const rev0 = (await snap(room, room.host)).json.data.room.revision;
  const g = await mkGuest(room, "Missed");
  const sse = await openSse("E3", room.id, room.host, rev0);
  const ev = await sse.waitFor("replayed participant.joined", isType("participant.joined"));
  t.eq(ev.json.payload.participantId, g.pid, "replayed event is the missed join");
  t.eq(ev.json.revision, rev0 + 1, "revision continues");
  sse.close();
  const caughtUp = await openSse("E3", room.id, room.host, rev0 + 1);
  await new Promise((r) => setTimeout(r, 400));
  t.ok(!caughtUp.frames.some(isType("participant.joined")), "nothing re-delivered when caught up");
  caughtUp.close();
});

sc("E4", "events: invite regeneration reaches connected guests (15 s race) without credentials", async (t) => {
  const room = await mkRoom();
  const g = await mkGuest(room, "Listener");
  const sse = await openSse("E4", room.id, g.jar);
  let newCode = "";
  const ev = await raced(sse.waitFor("room.invite_regenerated", isType("room.invite_regenerated")), async () => {
    newCode = (await post(`/api/rooms/${room.id}/invite/regenerate`, { jar: room.host })).json?.data?.code ?? "";
  });
  t.ok(ev, "regenerate event delivered");
  t.eq(secretsIn(JSON.stringify(sse.frames), [g.token, g.recovery, room.hostRecovery, room.host.tokenFor(room.id)]), [], "no credentials in frames");
  t.eq((await snap(room, g.jar)).status, 200, "the connected guest keeps access");
  t.eq(newCode.length, 6, "regenerate returned a code");
  sse.close();
});

// =====================================================================
// X  envelope over everything seen in this run
// =====================================================================
sc("X1", "every error response in this run is {error:{code,message}}; no 5xx; no internals leaked", async (t) => {
  const malformed = errorLog.filter((e) => {
    try {
      const j = JSON.parse(e.text);
      return !(Object.keys(j).join() === "error" && typeof j.error?.code === "string" && typeof j.error?.message === "string" && ["code,message", "code,details,message"].includes(Object.keys(j.error).sort().join()));
    } catch {
      return true;
    }
  });
  t.eq(malformed.map((e) => `${e.where} ${e.status} ${e.text.slice(0, 80)}`), [], `all ${errorLog.length} error responses have the envelope`);
  t.eq(serverErrors, [], "no 5xx anywhere in the run");
  const leak = errorLog.filter((e) => /postgres|drizzle|stack|node_modules|\bat \w+ \(|select .* from|ECONN/i.test(e.text));
  t.eq(leak.map((e) => `${e.where} ${e.text.slice(0, 80)}`), [], "no internals in error messages");
});

// ---------- runner ----------
async function main() {
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : undefined;
  try {
    await sql`SELECT 1 FROM rooms LIMIT 1`;
  } catch (e) {
    console.error(`Setup: ${DB_URL} has no migrated schema; start the dev server against it first (docs/contracts/slice-1-rooms.md). ${(e as Error).message}`);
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
      console.log(`       repro: timeout 120 node scripts/contract/rooms.ts --only ${s.id}`);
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
