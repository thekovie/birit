import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { axeClean, expectNoOverflow } from "./support/a11y";
import { createParty, joinParty, newPhone, partyTab } from "./support/helpers";

const WAIT = { timeout: 15_000 };
const TOKEN = process.env.E2E_ADMIN_TOKEN!;
const phone320 = { viewport: { width: 320, height: 640 } };
const rand = () => Math.random().toString(36).slice(2, 10);

test("admin approves a guest's suggestion and restores a hidden video; guests find both", async ({ page, browser }) => {
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://birit@localhost:5434/birit", { max: 1 });
  const tag = rand();
  const videoId = `adm${tag}`;
  const title = `Admin Fixture ${tag}`;
  const hiddenTitle = `Hidden Fixture ${tag}`;
  try {
    const { code } = await createParty(page, "Ate Joy");
    const guest = await newPhone(browser, phone320);
    const g = guest.page;
    await joinParty(g, code, "Kuya Ben");

    // The guest suggests a song while reserving a pasted link.
    await partyTab(g, "Songbook").click();
    await g.getByRole("button", { name: "Paste a YouTube link" }).click();
    await g.getByLabel("YouTube video link").fill(`https://youtu.be/${videoId}`);
    await expect(g.getByText(`Fixture Karaoke ${videoId}`)).toBeVisible(WAIT);
    await g.getByLabel("Add this to the shared songbook").check();
    await g.getByRole("button", { name: /Add details/ }).click();
    await g.getByLabel("Song title (optional)").fill(title);
    await g.getByLabel("Artist (optional)").fill("Fixture Artist");
    await g.getByRole("button", { name: "Reserve song" }).click();
    await expect(g.getByRole("status").filter({ hasText: "reserved" })).toBeVisible(WAIT);

    // A video flagged unavailable, waiting for Restore.
    const [song] = await sql`insert into songs (title, artist) values (${hiddenTitle}, 'Fixture Artist') returning id`;
    await sql`insert into karaoke_versions (song_id, video_id, label, is_default, status, failure_count, last_failure_rooms) values (${song.id}, ${`hid${tag}`}, 'Karaoke', true, 'UNAVAILABLE', 2, '["a","b"]')`;

    // Admin on a 320px phone.
    const admin = await newPhone(browser, phone320);
    const a = admin.page;
    await a.goto("/admin");
    await expect(a.getByRole("heading", { name: "Birit admin" })).toBeVisible();
    await expectNoOverflow(a, "admin signed out");
    await axeClean(a, "admin signed out");
    await a.getByLabel("Admin token").fill("not the token, not the token, not the token");
    await a.getByRole("button", { name: "Sign in" }).click();
    await expect(a.getByText("That token didn’t work.")).toBeVisible(WAIT);
    await a.getByLabel("Admin token").fill(TOKEN);
    await a.getByRole("button", { name: "Sign in" }).click();
    await expect(a.getByRole("heading", { name: /Song suggestions/ })).toBeVisible(WAIT);
    await expectNoOverflow(a, "admin signed in");
    await axeClean(a, "admin signed in");

    const card = a.getByRole("listitem").filter({ hasText: `Fixture Karaoke ${videoId}` });
    await expect(card.getByLabel("Title")).toHaveValue(title);
    await card.getByRole("button", { name: "Approve" }).click();
    await expect(a.getByRole("status").filter({ hasText: "Approved" })).toBeVisible(WAIT);
    await expect(card).toHaveCount(0, WAIT);

    const hidden = a.getByRole("listitem").filter({ hasText: hiddenTitle });
    await expect(hidden).toContainText("Failed in 2 parties");
    await hidden.getByRole("button", { name: "Restore" }).click();
    await expect(a.getByRole("status").filter({ hasText: "Restored" })).toBeVisible(WAIT);
    await expect(hidden).toHaveCount(0, WAIT);

    // Both now turn up in the guest's songbook search.
    for (const name of [title, hiddenTitle]) {
      await partyTab(g, "Songbook").click();
      await g.getByRole("searchbox", { name: "Search song or artist" }).fill(name);
      await expect(g.getByRole("button", { name: `Reserve ${name}` })).toBeVisible(WAIT);
    }

    await a.getByRole("button", { name: "Sign out" }).click();
    await expect(a.getByLabel("Admin token")).toBeVisible(WAIT);
    await guest.context.close();
    await admin.context.close();
  } finally {
    await sql`delete from songs where title in (${title}, ${hiddenTitle})`;
    await sql`delete from catalog_contributions where video_id = ${videoId}`;
    await sql.end();
  }
});

test("a suggestion can be rejected after an inline confirm", async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://birit@localhost:5434/birit", { max: 1 });
  const videoId = `rej${rand()}`;
  try {
    await sql`insert into catalog_contributions (video_id, suggested_title) values (${videoId}, 'Reject me')`;
    await page.goto("/admin");
    await page.getByLabel("Admin token").fill(TOKEN);
    await page.getByRole("button", { name: "Sign in" }).click();
    const card = page.getByRole("listitem").filter({ hasText: videoId });
    await expect(card).toContainText("Title unavailable", WAIT);
    await card.getByRole("button", { name: "Reject" }).click();
    await card.getByRole("group", { name: "Reject this suggestion?" }).getByRole("button", { name: "Reject" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Rejected" })).toBeVisible(WAIT);
    await expect(card).toHaveCount(0, WAIT);
  } finally {
    await sql`delete from catalog_contributions where video_id = ${videoId}`;
    await sql.end();
  }
});
