import { describe, expect, it } from "vitest";
import { buildCsp } from "@/lib/csp";

const base = { nonce: "abc", isDev: false, isHttps: true };

describe("buildCsp", () => {
  it("allows YouTube thumbnails everywhere", () => {
    expect(buildCsp(base)).toContain("img-src 'self' data: blob: https://i.ytimg.com");
  });
  it("allows the YouTube player only on the stage", () => {
    const page = buildCsp(base);
    expect(page).not.toContain("https://www.youtube.com");
    const stage = buildCsp({ ...base, stage: true });
    expect(stage).toContain("frame-src https://challenges.cloudflare.com https://www.youtube.com");
    expect(stage).toContain("https://www.youtube.com/iframe_api");
    expect(stage).toContain("https://www.youtube.com/s/player/");
  });
  it("uses the request nonce and forbids framing", () => {
    const csp = buildCsp(base);
    expect(csp).toContain("'nonce-abc'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
