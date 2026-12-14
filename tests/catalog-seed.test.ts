import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import seed from "../catalog/seed.json";
import { check, normalise, titleMatches } from "../scripts/catalog/verify";
import { seedSchema } from "@/server/catalog/seed-schema";

const REPORT = new URL("../catalog/verify-report.json", import.meta.url);
const fine = { title: "Dadalhin", artist: "Regine", aliases: [], categories: ["OPM"], versions: [{ videoId: "abcdefghijk", label: "Karaoke", isDefault: true }] };

describe("seed schema", () => {
  it("accepts a well-formed song", () => {
    expect(seedSchema.safeParse([fine]).success).toBe(true);
  });
  it.each([
    ["an unknown category", { categories: ["Rock"] }],
    ["Popular without a rank", { categories: ["Popular"] }],
    ["a rank without Popular", { popularRank: 2 }],
    ["no default version", { versions: [{ videoId: "abcdefghijk", label: "Karaoke", isDefault: false }] }],
    ["a bad video id", { versions: [{ videoId: "short", label: "Karaoke", isDefault: true }] }],
  ])("rejects %s", (_name, patch) => {
    expect(seedSchema.safeParse([{ ...fine, ...patch }]).success).toBe(false);
  });
  it("rejects the same video twice", () => {
    expect(seedSchema.safeParse([fine, { ...fine, title: "Other" }]).success).toBe(false);
  });
  it("accepts the committed seed", () => {
    expect(seedSchema.safeParse(seed).success).toBe(true);
  });
});

describe("catalog verify rules", () => {
  it("normalises accents, punctuation and case", () => {
    expect(normalise("  Pé-ña, ‘Dadalhin’!! ")).toBe("pe na dadalhin");
  });
  it("needs the song name and a karaoke word", () => {
    expect(titleMatches("Dadalhin - Regine Velasquez (Karaoke Version)", ["Dadalhin"])).toBe(true);
    expect(titleMatches("Dadalhin (Minus One)", ["Dadalhin"])).toBe(true);
    expect(titleMatches("Dadalhin official music video", ["Dadalhin"])).toBe(false);
    expect(titleMatches("Tadhana karaoke", ["Dadalhin"])).toBe(false);
    expect(titleMatches("Dadalhin Regine karaoke", ["Dadalhin Regine"])).toBe(true);
  });
  it("sorts oEmbed answers: 200 ok, 4xx rejected, 5xx retried once then unreachable", async () => {
    const answer = (status: number, title = "Dadalhin karaoke") => async () => ({ status, body: { title, author_name: "Chan" } });
    expect(await check("a", ["Dadalhin"], answer(200))).toMatchObject({ status: "ok", channel: "Chan" });
    expect(await check("a", ["Dadalhin"], answer(404))).toMatchObject({ status: "rejected" });
    expect(await check("a", ["Dadalhin"], answer(200, "Something else"))).toMatchObject({ status: "rejected" });
    let calls = 0;
    expect(await check("a", ["Dadalhin"], async () => (calls++, "timeout" as const))).toMatchObject({ status: "unreachable" });
    expect(calls).toBe(2);
    let flaky = 0;
    expect(await check("a", ["Dadalhin"], async () => (flaky++ === 0 ? { status: 503 } : { status: 200, body: { title: "Dadalhin karaoke" } }))).toMatchObject({ status: "ok" });
  });
});

describe("committed seed", () => {
  const ids = (seed as { versions: { videoId: string }[] }[]).flatMap((s) => s.versions.map((v) => v.videoId));
  it.skipIf(ids.length === 0 || !existsSync(REPORT))("has every video id ok in catalog/verify-report.json (run `pnpm catalog:verify`; skipped while the report is missing)", () => {
    const { results } = JSON.parse(readFileSync(REPORT, "utf8")) as { results: Record<string, { status: string }> };
    const notOk = ids.filter((id) => results[id]?.status !== "ok");
    expect(notOk).toEqual([]);
  });
});
