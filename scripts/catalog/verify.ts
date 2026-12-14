// Checks every video in catalog/seed.json against YouTube's public oEmbed endpoint (network needed; not run in CI).
// Run: pnpm catalog:verify   Exit 0: every id ok. Exit 1: some id is rejected or unreachable (see catalog/verify-report.json).
// Rewrites only each version's `channel` (from oEmbed author_name); never deletes: remove failures by hand and re-run.
import { readFileSync, writeFileSync } from "node:fs";

interface SeedSong {
  title: string;
  artist: string;
  aliases: string[];
  versions: { videoId: string; label: string; channel?: string | null; isDefault: boolean }[];
}
type Status = "ok" | "rejected" | "unreachable";
export interface Result {
  status: Status;
  reason?: string;
  title?: string;
}

const TIMEOUT_MS = 8000;
const GAP_MS = 300;
const SEED = new URL("../../catalog/seed.json", import.meta.url);
const REPORT = new URL("../../catalog/verify-report.json", import.meta.url);

/** Lowercase, no accents or punctuation, single spaces. */
export function normalise(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
}

/** The video title names the song (its title or an alias) and says it is a karaoke / minus-one / instrumental track. */
export function titleMatches(videoTitle: string, names: string[]): boolean {
  const title = normalise(videoTitle);
  const karaoke = /karaoke|minus one|instrumental/.test(title);
  return karaoke && names.some((name) => name.trim() !== "" && title.includes(normalise(name)));
}

type Fetched = { status: number; body?: { title?: string; author_name?: string } } | "timeout";

async function fetchOembed(videoId: string): Promise<Fetched> {
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { status: response.status, body: response.status === 200 ? ((await response.json()) as { title?: string; author_name?: string }) : undefined };
  } catch {
    return "timeout";
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 4xx means the id is bad; 5xx or no answer is retried once, then reported as unreachable (not a bad id, still a failure). */
export async function check(videoId: string, names: string[], fetcher: (id: string) => Promise<Fetched> = fetchOembed): Promise<Result & { channel?: string }> {
  let got = await fetcher(videoId);
  if (got === "timeout" || got.status >= 500) got = await fetcher(videoId);
  if (got === "timeout" || got.status >= 500) return { status: "unreachable", reason: got === "timeout" ? "no answer" : `HTTP ${got.status}` };
  if (got.status !== 200) return { status: "rejected", reason: `HTTP ${got.status}` };
  const title = got.body?.title ?? "";
  if (!titleMatches(title, names)) return { status: "rejected", reason: "title does not name the song and say karaoke / minus one / instrumental", title };
  return { status: "ok", title, channel: got.body?.author_name };
}

async function main(): Promise<void> {
  const seed = JSON.parse(readFileSync(SEED, "utf8")) as SeedSong[];
  const results: Record<string, Result> = {};
  let rewritten = false;
  for (const song of seed) {
    for (const version of song.versions) {
      const result = await check(version.videoId, [song.title, ...song.aliases]);
      results[version.videoId] = { status: result.status, reason: result.reason, title: result.title };
      if (result.status === "ok" && result.channel && result.channel !== version.channel) {
        version.channel = result.channel;
        rewritten = true;
      }
      if (result.status !== "ok") console.error(`${result.status}  ${version.videoId}  ${song.title} - ${song.artist}  (${result.reason})`);
      await wait(GAP_MS);
    }
  }
  if (rewritten) writeFileSync(SEED, `${JSON.stringify(seed, null, 2)}\n`);
  writeFileSync(REPORT, `${JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2)}\n`);
  const bad = Object.values(results).filter((r) => r.status !== "ok").length;
  console.log(`${Object.keys(results).length - bad} ok, ${bad} not ok`);
  process.exit(bad === 0 ? 0 : 1);
}

if (process.argv[1]?.endsWith("verify.ts")) await main();
