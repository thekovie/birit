import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { swRoute } from "@/lib/sw-route";
import { GET } from "@/app/sw.js/route";
import { OFFLINE_SCRIPT, offlineCsp, offlineHtml, readBuildId, swSource } from "@/server/service-worker";

describe("service worker script", () => {
  it("names its cache by build and ships the routing function and offline page", () => {
    const source = swSource("abc123");
    expect(source).toContain("birit-static-abc123");
    expect(source).toContain("OFFLINE_HTML");
    expect(source).toContain("swRoute");
    expect(() => new Function(source)).not.toThrow();
    expect(swSource("abc123")).toBe(source);
  });

  it("offline page CSP allows exactly its inline script", () => {
    const hash = createHash("sha256").update(OFFLINE_SCRIPT).digest("base64");
    expect(offlineCsp()).toContain(`script-src 'sha256-${hash}'`);
    expect(offlineHtml()).toContain(`<script>${OFFLINE_SCRIPT}</script>`);
    expect(offlineHtml()).toContain("Try again");
  });

  it("says what is wrong in Birit's words", () => {
    expect(offlineHtml()).toContain("Birit needs a connection to open this page");
    expect(offlineHtml()).toContain("#141714");
    expect(offlineHtml()).toContain("@media(prefers-color-scheme:light)");
    expect(offlineHtml()).toContain('content="dark light"');
  });

  it("offline page links to the cached start page, hidden until the script finds it", () => {
    expect(offlineHtml()).toContain('<a id="n" href="/new" hidden>Start a party on this phone</a>');
    expect(OFFLINE_SCRIPT).toContain('caches.match("/new",{ignoreVary:true})');
  });

  it("precaches the start page with the assets its HTML and stylesheets name", () => {
    const source = swSource("abc123");
    expect(source).toContain('fetch("/new")');
    expect(source).toContain("/\\/_next\\/static\\/");
    expect(source).toContain('kind === "shell"');
  });

  it("routes: /api and other origins pass, hashed assets are cached, /new is the shell, other pages fall back", () => {
    const get = (path: string, mode = "cors", origin = "https://b.test") => swRoute(new URL(path, origin), { method: "GET", mode, headers: new Headers() }, "https://b.test");
    expect(get("/api/rooms/1")).toBe("pass");
    expect(get("https://www.youtube.com/iframe_api")).toBe("pass");
    expect(get("/_next/static/chunks/a.js")).toBe("static");
    expect(get("/new", "navigate")).toBe("shell");
    expect(get("/p/abc", "navigate")).toBe("navigate");
    expect(swRoute(new URL("/new", "https://b.test"), { method: "POST", mode: "navigate", headers: new Headers() }, "https://b.test")).toBe("pass");
  });

  it("reads the build id lazily and says nothing when it is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "birit-sw-"));
    expect(readBuildId(dir)).toBeNull();
    mkdirSync(join(dir, ".next"));
    writeFileSync(join(dir, ".next", "BUILD_ID"), "xyz\n");
    expect(readBuildId(dir)).toBe("xyz");
  });

  it("/sw.js is JavaScript that must be revalidated, and 404 without a build", async () => {
    const dir = mkdtempSync(join(tmpdir(), "birit-sw-"));
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.stubEnv("NODE_ENV", "production");
    expect(GET().status).toBe(404);
    mkdirSync(join(dir, ".next"));
    writeFileSync(join(dir, ".next", "BUILD_ID"), "build42");
    const res = GET();
    cwd.mockRestore();
    vi.unstubAllEnvs();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/javascript");
    expect(res.headers.get("Cache-Control")).toBe("no-cache");
    expect(await res.text()).toContain("birit-static-build42");
  });

  it("/sw.js is a 404 outside production, so dev never serves a stale build's worker", () => {
    const dir = mkdtempSync(join(tmpdir(), "birit-sw-"));
    mkdirSync(join(dir, ".next"));
    writeFileSync(join(dir, ".next", "BUILD_ID"), "stale");
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.stubEnv("NODE_ENV", "development");
    const status = GET().status;
    vi.unstubAllEnvs();
    cwd.mockRestore();
    expect(status).toBe(404);
  });
});
