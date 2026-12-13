// Graceful-shutdown check: start the built app, hold an event stream open, send SIGTERM, expect exit code 0 within 6 s.
// Needs `pnpm build` first and DATABASE_URL in the environment. Usage: node scripts/shutdown-check.mjs [port]
import { spawn } from "node:child_process";

const port = process.argv[2] ?? "3120";
const base = `http://127.0.0.1:${port}`;
const LIMIT_MS = 6000;

const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", port], {
  // Empty Turnstile keys beat any .env file, so room creation needs no token.
  env: { ...process.env, NEXT_MANUAL_SIG_HANDLE: "1", APP_URL: process.env.APP_URL ?? base, TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "" },
  stdio: ["ignore", "inherit", "inherit"],
});
const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
const fail = (message) => {
  console.error(`shutdown-check FAILED: ${message}`);
  child.kill("SIGKILL");
  process.exit(1);
};

for (let i = 0; ; i++) {
  if (i === 60) fail("app never became healthy");
  if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 500));
}

const create = await fetch(`${base}/api/rooms`, { method: "POST", headers: { "content-type": "application/json", origin: base, "idempotency-key": "shutdown-check-0001" }, body: JSON.stringify({ hostName: "Check" }) });
if (create.status !== 201) fail(`could not create a room (status ${create.status})`);
const { data: { id } } = await create.json();
const cookie = create.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const stream = await fetch(`${base}/api/rooms/${id}/events`, { headers: { cookie } });
if (stream.status !== 200) fail(`event stream did not open (status ${stream.status})`);
const reader = stream.body.getReader();
await reader.read();

const started = Date.now();
child.kill("SIGTERM");
const result = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), LIMIT_MS))]);
if (!result) fail(`still running ${LIMIT_MS} ms after SIGTERM`);
if (result.code !== 0) fail(`exit code ${result.code} (signal ${result.signal})`);
console.log(`shutdown-check ok: exited 0 in ${Date.now() - started} ms`);
