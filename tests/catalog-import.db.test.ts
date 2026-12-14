import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { importCatalog } from "@/server/catalog/import";
import { karaokeVersions, songAliases, songs } from "@/server/db/schema";
import { searchSongbook } from "@/server/reservations/songbook";
import { resetDb, testDb } from "./helpers/db";

const db = () => testDb();
const vid = (n: number) => `seed${String(n).padStart(7, "0")}`;
const version = (n: number, isDefault = false, label = "Karaoke") => ({ videoId: vid(n), label, channel: "Chan", isDefault });
const song = (title: string, n: number, extra: Record<string, unknown> = {}) => ({
  title,
  artist: "Regine Velasquez",
  aliases: [],
  categories: ["OPM"],
  versions: [version(n, true)],
  ...extra,
});
const versionOf = async (n: number) => (await db().select().from(karaokeVersions).where(eq(karaokeVersions.videoId, vid(n))))[0];

beforeEach(() => resetDb());

describe("importCatalog", () => {
  it("inserts songs and published seed versions, then changes nothing on a second run", async () => {
    const seed = [song("Dadalhin", 1, { aliases: ["Dadalhin Karaoke"], categories: ["Popular", "OPM"], popularRank: 1 }), song("Tadhana", 2)];
    const first = await importCatalog(db(), seed);
    expect(first).toEqual({ versionsAdded: 2, versionsUpdated: 0, versionsSkipped: 0 });
    expect(await db().select().from(songs)).toHaveLength(2);
    expect((await versionOf(1)).status).toBe("PUBLISHED");
    expect((await versionOf(1)).source).toBe("seed");

    const second = await importCatalog(db(), seed);
    expect(second).toEqual({ versionsAdded: 0, versionsUpdated: 0, versionsSkipped: 0 });
    expect(await db().select().from(songs)).toHaveLength(2);
    expect(await db().select().from(songAliases)).toHaveLength(1);
  });

  it("leaves a community row with a seed video id untouched", async () => {
    const [other] = await db().insert(songs).values({ title: "Else", artist: "Someone" }).returning({ id: songs.id });
    await db().insert(karaokeVersions).values({ songId: other.id, videoId: vid(1), label: "Mine", channel: null, status: "PUBLISHED", source: "community" });
    const result = await importCatalog(db(), [song("Dadalhin", 1)]);
    expect(result.versionsSkipped).toBe(1);
    const row = await versionOf(1);
    expect(row).toMatchObject({ songId: other.id, label: "Mine", source: "community" });
  });

  it("keeps an UNAVAILABLE seed version unavailable and refreshes only label, channel and song", async () => {
    await importCatalog(db(), [song("Dadalhin", 1)]);
    await db().update(karaokeVersions).set({ status: "UNAVAILABLE", failureCount: 2, lastFailureRooms: ["a", "b"] }).where(eq(karaokeVersions.videoId, vid(1)));
    const changed = song("Dadalhin", 1, { versions: [{ ...version(1, true, "Karaoke (female key)"), channel: "New channel" }] });
    expect((await importCatalog(db(), [changed])).versionsUpdated).toBe(1);
    expect(await versionOf(1)).toMatchObject({ status: "UNAVAILABLE", failureCount: 2, lastFailureRooms: ["a", "b"], label: "Karaoke (female key)", channel: "New channel" });
  });

  it("does not make a seed version the default when the song already has one, whatever its status or source", async () => {
    const [existing] = await db().insert(songs).values({ title: "Dadalhin", artist: "regine velasquez" }).returning({ id: songs.id });
    await db().insert(karaokeVersions).values({ songId: existing.id, videoId: vid(9), label: "Theirs", isDefault: true, status: "UNAVAILABLE", source: "community" });
    await importCatalog(db(), [song("Dadalhin", 1)]);
    expect(await db().select().from(songs)).toHaveLength(1);
    expect((await versionOf(1)).isDefault).toBe(false);
    expect((await versionOf(9)).isDefault).toBe(true);
  });

  it("finds songs case-insensitively and keeps one default per song", async () => {
    await importCatalog(db(), [song("Dadalhin", 1, { versions: [version(1, true), version(2)] }), song("DADALHIN", 3, { artist: "REGINE VELASQUEZ", versions: [version(3, true)] })]);
    expect(await db().select().from(songs)).toHaveLength(1);
    const defaults = (await db().select().from(karaokeVersions)).filter((v) => v.isDefault);
    expect(defaults).toHaveLength(1);
  });

  it("adds an alias once, ignoring case", async () => {
    await importCatalog(db(), [song("Dadalhin", 1, { aliases: ["Dadalhin Regine"] })]);
    await importCatalog(db(), [song("Dadalhin", 1, { aliases: ["dadalhin regine", "Dadalhin Minus One"] })]);
    expect((await db().select().from(songAliases)).map((a) => a.alias).sort()).toEqual(["Dadalhin Minus One", "Dadalhin Regine"]);
  });

  it("sets categories and rank from the seed and the songbook finds it", async () => {
    await importCatalog(db(), [song("Dadalhin", 1, { aliases: ["Dadalhin Regine"], categories: ["Popular"], popularRank: 3 })]);
    const [row] = await db().select().from(songs);
    expect(row).toMatchObject({ categories: ["Popular"], popularRank: 3 });
    expect((await searchSongbook(db(), "dadalhin", "Popular")).map((s) => s.title)).toEqual(["Dadalhin"]);
  });

  it("drops a hidden default from the songbook, so [+] has no default and opens the version sheet", async () => {
    await importCatalog(db(), [song("Dadalhin", 1, { versions: [version(1, true), version(2, false, "Karaoke (alternate)")] })]);
    await db().update(karaokeVersions).set({ status: "UNAVAILABLE" }).where(eq(karaokeVersions.videoId, vid(1)));
    const [found] = await searchSongbook(db(), "dadalhin", "");
    expect(found.versions.map((v) => v.label)).toEqual(["Karaoke (alternate)"]);
    expect(found.versions.some((v) => v.isDefault)).toBe(false);
  });

  it("rejects a seed that breaks the schema before writing anything", async () => {
    const twoDefaults = song("Dadalhin", 1, { versions: [version(1, true), version(2, true)] });
    await expect(importCatalog(db(), [song("Tadhana", 3), twoDefaults])).rejects.toThrow();
    expect(await db().select().from(songs)).toHaveLength(0);
  });
});
