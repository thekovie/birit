import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as approveRoute } from "@/app/api/admin/contributions/[id]/approve/route";
import { POST as rejectRoute } from "@/app/api/admin/contributions/[id]/reject/route";
import { DELETE as signOutRoute, POST as signInRoute } from "@/app/api/admin/session/route";
import { POST as restoreRoute } from "@/app/api/admin/versions/[id]/restore/route";
import { adminSessions, catalogContributions, karaokeVersions, songs, videoMetadataCache } from "@/server/db/schema";
import { searchSongbook } from "@/server/reservations/songbook";
import { Browser } from "./helpers/http";
import { resetDb, testDb } from "./helpers/db";

vi.mock("next/headers", () => import("./helpers/headers-mock"));

const db = () => testDb();
const TOKEN = process.env.ADMIN_TOKEN ?? "test-admin-token-0123456789abcdef0123";
const vid = (n: number) => `adm${String(n).padStart(8, "0")}`;

beforeEach(async () => {
  await resetDb();
  delete (globalThis as Record<string, unknown>)["__birit_admin-signin-limiter"];
});

async function admin() {
  const b = new Browser();
  expect((await b.call(signInRoute, { body: { token: TOKEN } })).status).toBe(200);
  return b;
}
async function pend(n: number, fields: Partial<typeof catalogContributions.$inferInsert> = {}) {
  const [row] = await db().insert(catalogContributions).values({ videoId: vid(n), ...fields }).returning({ id: catalogContributions.id });
  return row.id;
}
const approve = (b: Browser, id: string, body: Record<string, unknown> = { title: "Dadalhin", artist: "Regine", label: "" }) => b.call<{ created: boolean }>(approveRoute, { params: { id }, body });
const status = async (id: string) => (await db().select().from(catalogContributions).where(eq(catalogContributions.id, id)))[0];
const versionOf = async (n: number) => (await db().select().from(karaokeVersions).where(eq(karaokeVersions.videoId, vid(n))))[0];

describe("admin session", () => {
  it("rejects a wrong token with 401 BAD_TOKEN and sets no cookie", async () => {
    const b = new Browser();
    const res = await b.call(signInRoute, { body: { token: "nope" } });
    expect(res.status).toBe(401);
    expect(res.error?.code).toBe("BAD_TOKEN");
    expect(b.jar.size).toBe(0);
  });

  it("signs in with a hashed 8 hour session, and the cookie opens the admin routes", async () => {
    const b = await admin();
    const [session] = await db().select().from(adminSessions);
    expect(session.hash).not.toBe(b.jar.get("birit_admin"));
    expect(session.expiresAt.getTime() - Date.now()).toBeGreaterThan(7.9 * 3600_000);
    const id = await pend(1);
    expect((await b.call(rejectRoute, { params: { id } })).status).toBe(200);
  });

  it("refuses admin routes without a session, with an unknown cookie, or after expiry", async () => {
    const id = await pend(1);
    const stranger = new Browser();
    expect((await stranger.call(rejectRoute, { params: { id } })).status).toBe(401);
    stranger.jar.set("birit_admin", "made-up");
    expect((await stranger.call(rejectRoute, { params: { id } })).status).toBe(401);
    const b = await admin();
    await db().update(adminSessions).set({ expiresAt: new Date(Date.now() - 1000) });
    const res = await b.call(rejectRoute, { params: { id } });
    expect(res.status).toBe(401);
    expect((await status(id)).status).toBe("PENDING");
  });

  it("clears expired sessions on the next sign-in", async () => {
    await admin();
    await db().update(adminSessions).set({ expiresAt: new Date(Date.now() - 1000) });
    await admin();
    expect(await db().select().from(adminSessions)).toHaveLength(1);
  });

  it("signs out: the row and the cookie go", async () => {
    const b = await admin();
    expect((await b.call(signOutRoute, { method: "DELETE" })).status).toBe(200);
    expect(await db().select().from(adminSessions)).toHaveLength(0);
    expect(b.jar.has("birit_admin")).toBe(false);
  });

  it("limits sign-in tries per address to 5 a minute with 429", async () => {
    const b = new Browser("10.9.9.9");
    for (let i = 0; i < 5; i++) expect((await b.call(signInRoute, { body: { token: "nope" } })).status).toBe(401);
    const res = await b.call(signInRoute, { body: { token: TOKEN } });
    expect(res.status).toBe(429);
    expect(res.error?.message).toBe("Too many tries. Wait a minute and try again.");
  });
});

describe("approve", () => {
  it("creates the song and a published community default, and the songbook finds it", async () => {
    const b = await admin();
    const id = await pend(1);
    expect((await searchSongbook(db(), "dadalhin", "")).length).toBe(0);
    await db().insert(videoMetadataCache).values({ videoId: vid(1), title: "x", channel: "Cache channel", thumbnailUrl: "t", oembedStatus: "ok" });
    expect((await approve(b, id)).data).toEqual({ created: true });
    expect(await versionOf(1)).toMatchObject({ status: "PUBLISHED", source: "community", isDefault: true, label: "Karaoke", channel: "Cache channel" });
    expect((await status(id)).status).toBe("APPROVED");
    expect((await status(id)).reviewedAt).not.toBeNull();
    expect((await searchSongbook(db(), "dadalhin", "")).map((s) => s.title)).toEqual(["Dadalhin"]);
  });

  it("attaches to an existing song ignoring case, and does not steal the default unless asked", async () => {
    const b = await admin();
    const [song] = await db().insert(songs).values({ title: "Dadalhin", artist: "Regine" }).returning({ id: songs.id });
    await db().insert(karaokeVersions).values({ songId: song.id, videoId: vid(9), label: "Old", isDefault: true, status: "PUBLISHED", source: "seed" });
    await approve(b, await pend(1), { title: "DADALHIN", artist: "regine", label: "Female key" });
    expect(await db().select().from(songs)).toHaveLength(1);
    expect(await versionOf(1)).toMatchObject({ songId: song.id, isDefault: false, label: "Female key" });
    await approve(b, await pend(2), { title: "Dadalhin", artist: "Regine", label: "", makeDefault: true });
    expect((await versionOf(2)).isDefault).toBe(true);
    expect((await versionOf(9)).isDefault).toBe(false);
  });

  it("takes over as default when the old default is UNAVAILABLE", async () => {
    const b = await admin();
    const [song] = await db().insert(songs).values({ title: "Dadalhin", artist: "Regine" }).returning({ id: songs.id });
    await db().insert(karaokeVersions).values({ songId: song.id, videoId: vid(9), label: "Old", isDefault: true, status: "UNAVAILABLE", source: "seed" });
    await approve(b, await pend(1));
    expect((await versionOf(1)).isDefault).toBe(true);
    expect((await versionOf(9)).isDefault).toBe(false);
  });

  it("adds no second version when the video is already a version, and still closes the suggestion", async () => {
    const b = await admin();
    const [song] = await db().insert(songs).values({ title: "Dadalhin", artist: "Regine" }).returning({ id: songs.id });
    await db().insert(karaokeVersions).values({ songId: song.id, videoId: vid(1), label: "Existing", status: "PUBLISHED", source: "seed" });
    const id = await pend(1);
    expect((await approve(b, id)).data).toEqual({ created: false });
    expect(await db().select().from(karaokeVersions)).toHaveLength(1);
    expect((await status(id)).status).toBe("APPROVED");
  });

  it("needs a title and an artist", async () => {
    const b = await admin();
    const id = await pend(1);
    for (const body of [{ title: "", artist: "Regine", label: "" }, { title: "Dadalhin", artist: "  ", label: "" }]) {
      const res = await approve(b, id, body);
      expect(res.status).toBe(422);
      expect(res.error?.message).toBe("Add a title and an artist.");
    }
    expect((await status(id)).status).toBe("PENDING");
  });

  it("answers 409 for a suggestion that was already handled, 404 for an unknown or malformed id", async () => {
    const b = await admin();
    const id = await pend(1);
    await approve(b, id);
    expect((await approve(b, id)).status).toBe(409);
    expect((await approve(b, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await approve(b, "not-a-uuid")).status).toBe(404);
  });

  it("never lists an unapproved suggestion in the songbook", async () => {
    await pend(1, { suggestedTitle: "Dadalhin", suggestedArtist: "Regine" });
    expect(await searchSongbook(db(), "dadalhin", "")).toEqual([]);
  });
});

describe("reject", () => {
  it("marks it rejected, once", async () => {
    const b = await admin();
    const id = await pend(1);
    expect((await b.call(rejectRoute, { params: { id } })).status).toBe(200);
    expect(await status(id)).toMatchObject({ status: "REJECTED" });
    expect((await status(id)).reviewedAt).not.toBeNull();
    expect((await b.call(rejectRoute, { params: { id } })).status).toBe(409);
    expect((await approve(b, id)).status).toBe(409);
  });
});

describe("restore", () => {
  async function hidden() {
    const [song] = await db().insert(songs).values({ title: "Tadhana", artist: "UDD" }).returning({ id: songs.id });
    const [v] = await db().insert(karaokeVersions).values({ songId: song.id, videoId: vid(1), label: "K", status: "UNAVAILABLE", failureCount: 2, lastFailureRooms: ["a", "b"] }).returning({ id: karaokeVersions.id });
    return v.id;
  }

  it("publishes again and resets the failure history", async () => {
    const b = await admin();
    const id = await hidden();
    expect((await b.call(restoreRoute, { params: { id } })).status).toBe(200);
    expect(await versionOf(1)).toMatchObject({ status: "PUBLISHED", failureCount: 0, lastFailureRooms: [] });
  });

  it("answers 409 for a version that isn't hidden and 404 for an unknown one", async () => {
    const b = await admin();
    const id = await hidden();
    await b.call(restoreRoute, { params: { id } });
    expect((await b.call(restoreRoute, { params: { id } })).status).toBe(409);
    expect((await b.call(restoreRoute, { params: { id: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
  });
});
