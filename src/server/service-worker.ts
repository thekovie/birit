import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MARK_DOTS, MARK_STEMS } from "@/components/brand/mark";
import { BRAND_HEX } from "@/lib/brand";
import { swRoute } from "@/lib/sw-route";

/** `.next/BUILD_ID` doesn't exist yet while `next build` collects page data, so it is only read on the first request. */
export function readBuildId(dir = process.cwd()): string | null {
  try {
    return readFileSync(join(dir, ".next", "BUILD_ID"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

// Picks the title once the page is shown; "Can't reach Birit" when the phone thinks it's online (weak signal).
export const OFFLINE_SCRIPT = `var t=navigator.onLine?"Can\\u2019t reach Birit":"You\\u2019re offline";document.title=t+" \\u00b7 Birit";document.getElementById("t").textContent=t;document.getElementById("r").onclick=function(){location.reload()};caches.match("/new",{ignoreVary:true}).then(function(m){if(m)document.getElementById("n").hidden=false}).catch(function(){});`;

const markSvg = `<svg viewBox="0 0 48 48" width="32" height="32" aria-hidden="true">${MARK_STEMS.map((s) => `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.r}" fill="var(--fg)"/>`).join("")}${MARK_DOTS.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}" fill="var(${d.accent ? "--accent" : "--fg"})"/>`).join("")}</svg>`;

/** Self-contained offline page: no network, no files (its CSP blocks fonts), so a system font and the mark as inline SVG. Dark by default, light by prefers-color-scheme. */
export function offlineHtml(): string {
  const { bg, bgLight, fg, primary, primaryLight, lineStrong, lineStrongLight } = BRAND_HEX;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark light"><title>You’re offline · Birit</title><style>
:root{color-scheme:dark light;--bg:${bg};--fg:${fg};--accent:${primary};--on:${bg};--line:${lineStrong}}
@media(prefers-color-scheme:light){:root{--bg:${bgLight};--fg:${bg};--accent:${primaryLight};--on:#fff;--line:${lineStrongLight}}}
*{box-sizing:border-box}html{-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%;background:var(--bg)}
body{margin:0;min-height:100dvh;display:flex;flex-direction:column;justify-content:center;gap:1rem;max-width:28rem;margin-inline:auto;padding:max(1.5rem,env(safe-area-inset-top)) max(1.25rem,env(safe-area-inset-right)) max(1.5rem,env(safe-area-inset-bottom)) max(1.25rem,env(safe-area-inset-left));background:var(--bg);color:var(--fg);font:1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.b{display:flex;align-items:center;gap:.4rem;font-weight:800;font-size:1.5rem;letter-spacing:-.02em}
h1{margin:0;font:800 2.25rem/1.1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:-.02em}p{margin:0;opacity:.85;text-wrap:balance}
button{touch-action:manipulation;margin-top:.5rem;min-height:3.25rem;width:100%;border:0;border-radius:10px;background:var(--accent);color:var(--on);font:inherit;font-weight:600;cursor:pointer}
button:active{transform:scale(.97)}button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
a{display:flex;align-items:center;justify-content:center;min-height:3.25rem;border-radius:10px;border:1.5px solid var(--line);color:var(--fg);font-weight:600;text-decoration:none}a[hidden]{display:none}a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
@media(min-width:480px){button,a{width:auto;align-self:flex-start;padding-inline:2rem}}
</style></head><body><main style="display:contents"><div class="b">${markSvg}Birit</div><h1 id="t">You’re offline</h1><p>Birit needs a connection to open this page</p><button id="r" type="button">Try again</button><a id="n" href="/new" hidden>Start a party on this phone</a></main><script>${OFFLINE_SCRIPT}</script></body></html>`;
}

/** The page's own CSP: the inline script runs only by its hash, nothing else loads. */
export function offlineCsp(): string {
  const hash = createHash("sha256").update(OFFLINE_SCRIPT).digest("base64");
  return `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'`;
}

// Must be byte-identical for a whole deploy: the browser's update check compares bytes. New cache name per build.
export function swSource(buildId: string): string {
  return `const CACHE = ${JSON.stringify(`birit-static-${buildId}`)};
const OFFLINE_HTML = ${JSON.stringify(offlineHtml())};
const OFFLINE_CSP = ${JSON.stringify(offlineCsp())};
const SHELL_WAIT_MS = 3000;
const swRoute = ${swRoute.toString()};
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(["/icon.svg", "/pwa-icon/192"]).then(() => cacheShell(cache))).catch(() => {}).then(() => self.skipWaiting()));
});
// The start page and what it needs to render offline. Its HTML carries the CSP nonce in header and body, so the stored response is replayed whole.
async function cacheShell(cache) {
  const response = await fetch("/new");
  if (response.status !== 200) return;
  const html = await response.clone().text();
  const urls = new Set(html.match(/\\/_next\\/static\\/[^"'\\\\\\s<>)]+/g));
  const sheets = [...urls].filter((u) => u.endsWith(".css"));
  for (const sheet of sheets) {
    const css = await (await fetch(sheet)).text();
    for (const m of css.matchAll(/url\\(["']?(\\/_next\\/static\\/[^"')]+)/g)) urls.add(m[1]);
  }
  await cache.addAll([...urls]);
  // Last, so the offline link never opens a page whose chunks are missing.
  await cache.put("/new", response);
}
// Weak signal: after SHELL_WAIT_MS the stored page opens instead of hanging; the network answer is dropped.
async function shell(request) {
  const cached = () => caches.match("/new", { ignoreVary: true });
  const wait = new Promise((resolve) => setTimeout(() => resolve(null), SHELL_WAIT_MS));
  const network = fetch(request).catch(() => null);
  const first = await Promise.race([network, wait]);
  if (first) return first;
  return (await cached()) || (await network) || offline();
}
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("birit-static-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
function offline() {
  return new Response(OFFLINE_HTML, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": OFFLINE_CSP, "Cache-Control": "no-store" } });
}
// Only 200s are stored: a cached error on an immutable URL would stick until the next deploy.
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // Not awaited: a full or private-mode cache must never fail the asset itself.
  if (response.status === 200) cache.put(request, response.clone()).catch(() => {});
  return response;
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const kind = swRoute(new URL(request.url), request, self.location.origin);
  if (kind === "static") event.respondWith(cacheFirst(request));
  else if (kind === "shell") event.respondWith(shell(request));
  else if (kind === "navigate") event.respondWith(fetch(request).catch(offline));
});
`;
}
