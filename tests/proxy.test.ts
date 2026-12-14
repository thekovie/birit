import { describe, expect, it } from "vitest";
import { isSameOrigin } from "@/proxy";

const req = (origin: string | null) => ({ headers: new Headers(origin ? { origin } : {}), nextUrl: { origin: "http://localhost:3110" } });

describe("isSameOrigin", () => {
  it("accepts the request's own origin", () => {
    expect(isSameOrigin(req("http://localhost:3110"), undefined)).toBe(true);
  });
  it("accepts the APP_URL origin, ignoring its path", () => {
    expect(isSameOrigin(req("https://birit.example"), "https://birit.example/app")).toBe(true);
  });
  it("rejects a request without an Origin header", () => {
    expect(isSameOrigin(req(null), "https://birit.example")).toBe(false);
  });
  it("rejects another origin, including a look-alike host or port", () => {
    expect(isSameOrigin(req("https://evil.example"), "https://birit.example")).toBe(false);
    expect(isSameOrigin(req("http://localhost:3111"), undefined)).toBe(false);
    expect(isSameOrigin(req("https://birit.example.evil.example"), "https://birit.example")).toBe(false);
  });
});
