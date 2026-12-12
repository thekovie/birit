import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { axeClean, expectNoOverflow } from "./support/a11y";
import { createParty, joinParty, newPhone } from "./support/helpers";

const WAIT = { timeout: 15_000 };
const GUEST_SONG = "abcdefghijk";
const HOST_SONG = "ccccccccccc";
const phone320 = { viewport: { width: 320, height: 640 } };

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Party" }).getByRole("button", { name, exact: true });

async function pasteAndReserve(page: Page, id: string, title = `Fixture Karaoke ${id}`) {
  await page.getByRole("button", { name: "Paste a YouTube link" }).click();
  await page.getByLabel("YouTube video link").fill(`https://youtu.be/${id}`);
  await expect(page.getByText(title)).toBeVisible(WAIT);
  await page.getByRole("button", { name: "Reserve song" }).click();
}

test("guest pastes a link, host reorders, queue and songbook fit 320px", async ({ page, browser }) => {
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://birit@localhost:5434/birit", { max: 1 });
  const fixture = "Fixture Tadhana";
  try {
    const { code } = await createParty(page, "Ate Joy", "Videoke ni Lola");
    const guest = await newPhone(browser, phone320);
    const g = guest.page;
    await joinParty(g, code, "Kuya Ben");

    // Home -> Songbook; nothing in the catalog yet means the soft empty state.
    await g.getByRole("button", { name: "Reserve a song" }).click();
    await expect(g.getByRole("heading", { name: "Songbook" })).toBeVisible();
    const [{ n }] = await sql`select count(*)::int as n from songs`;
    if (n === 0) {
      await expect(g.getByText("The songbook fills up soon — paste a YouTube link for now")).toBeVisible(WAIT);
      await expect(g.getByRole("group", { name: "Categories" })).toHaveCount(0);
    }

    // Songbook with fixture songs: search, one-tap reserve with Undo.
    const [song] = await sql`insert into songs (title, artist, categories, popular_rank) values (${fixture}, 'UDD', '{Popular}', 1) returning id`;
    await sql`insert into karaoke_versions (song_id, video_id, label, channel, is_default, status) values (${song.id}, 'fixtureAAA1', 'Karaoke', 'Fixture Channel', true, 'PUBLISHED'), (${song.id}, 'fixtureBBB2', 'Female key', 'Other Channel', false, 'PUBLISHED')`;
    await tab(g, "Home").click();
    await tab(g, "Songbook").click();
    await expect(g.getByRole("group", { name: "Categories" })).toBeVisible(WAIT);
    await g.getByRole("searchbox", { name: "Search song or artist" }).fill("tadhna");
    await expect(g.getByRole("button", { name: `Reserve ${fixture}` })).toBeVisible(WAIT);
    await expectNoOverflow(g, "songbook");
    await axeClean(g, "songbook");
    await g.getByRole("button", { name: `Reserve ${fixture}` }).click();
    await expect(g.getByRole("status").filter({ hasText: `${fixture} reserved` })).toBeVisible(WAIT);
    await g.getByRole("button", { name: "Undo" }).click();
    await tab(g, "Queue").click();
    await expect(g.getByText("Nothing in the queue")).toBeVisible(WAIT);

    // Paste sheet: a removed video is blocked; a good link previews and reserves.
    await tab(g, "Songbook").click();
    await g.getByRole("button", { name: "Paste a YouTube link" }).click();
    await g.getByLabel("YouTube video link").fill("https://youtu.be/gone1234567");
    await expect(g.getByText("This video looks private or removed. Try another link.")).toBeVisible(WAIT);
    await expect(g.getByRole("button", { name: "Reserve song" })).toBeDisabled();
    await g.getByLabel("YouTube video link").fill(`https://youtu.be/${GUEST_SONG}?list=RDabc`);
    await expect(g.getByText(`Fixture Karaoke ${GUEST_SONG}`)).toBeVisible(WAIT);
    await expectNoOverflow(g, "paste sheet");
    await axeClean(g, "paste sheet");
    await g.getByRole("button", { name: "Reserve song" }).click();
    await expect(g.getByRole("status").filter({ hasText: "reserved · #1 in line" })).toBeVisible(WAIT);

    // The host sees it in the Queue, then reserves their own song.
    await tab(page, "Queue").click();
    await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: `Fixture Karaoke ${GUEST_SONG}` })).toContainText("Kuya Ben", WAIT);
    await expect(page.getByTestId("queue-header")).toHaveText("Fair rotation · 1 song left");
    await tab(page, "Songbook").click();
    await pasteAndReserve(page, HOST_SONG);
    await tab(page, "Queue").click();
    await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(2, WAIT);
    await expect(page.getByRole("main").getByRole("listitem").first()).toContainText(`Fixture Karaoke ${GUEST_SONG}`);

    // Host Play next reorders the guest's screen.
    await page.getByRole("button", { name: `Options for Fixture Karaoke ${HOST_SONG}` }).click();
    await page.getByRole("button", { name: "Play next" }).click();
    await tab(g, "Queue").click();
    await expect(g.getByRole("main").getByRole("listitem").first()).toContainText(`Fixture Karaoke ${HOST_SONG}`, WAIT);
    await expect(g.getByRole("main").getByRole("listitem").nth(1)).toContainText("You");
    await expectNoOverflow(g, "queue");
    await axeClean(g, "queue");

    // Someone else already has this one: warn, offer Reserve anyway.
    await tab(g, "Songbook").click();
    await g.getByRole("button", { name: "Paste a YouTube link" }).click();
    await g.getByLabel("YouTube video link").fill(`https://youtu.be/${HOST_SONG}`);
    await expect(g.getByText("Ate Joy already has this song in the queue.")).toBeVisible(WAIT);
    await expect(g.getByRole("button", { name: "Reserve anyway" })).toBeEnabled();
    await g.keyboard.press("Escape");

    // Guest cancels their own song.
    await tab(g, "Home").click();
    await g.getByRole("button", { name: `Options for Fixture Karaoke ${GUEST_SONG}` }).click();
    await g.getByRole("button", { name: "Cancel song" }).click();
    await g.getByRole("group", { name: "Cancel this song?" }).getByRole("button", { name: "Cancel song" }).click();
    await expect(g.getByText("Nothing reserved yet.")).toBeVisible(WAIT);
    await guest.context.close();
  } finally {
    await sql`delete from songs where title = ${fixture}`;
    await sql.end();
  }
});

test("a long unbroken title never widens Songbook or Queue at 320px", async ({ browser }) => {
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://birit@localhost:5434/birit", { max: 1 });
  const longTitle = "m".repeat(60);
  const longSong = "n".repeat(60);
  const phone = await newPhone(browser, phone320);
  const p = phone.page;
  try {
    await createParty(p, "Ate Joy");
    const [song] = await sql`insert into songs (title, artist, categories, popular_rank) values (${longSong}, ${longSong}, '{Popular}', 1) returning id`;
    await sql`insert into karaoke_versions (song_id, video_id, label, channel, is_default, status) values (${song.id}, 'fixtureCCC3', ${longSong}, ${longSong}, true, 'PUBLISHED')`;
    await tab(p, "Songbook").click();
    await pasteAndReserve(p, "longaaaaaaa", longTitle);
    await expect(p.getByRole("status").filter({ hasText: "reserved" })).toBeVisible(WAIT);
    await tab(p, "Home").click();
    await tab(p, "Songbook").click();
    await expect(p.getByRole("group", { name: "Categories" })).toBeVisible(WAIT);
    await expect(p.getByRole("heading", { name: "RESERVED TONIGHT" })).toBeVisible(WAIT);
    await expectNoOverflow(p, "songbook");
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await tab(p, "Queue").click();
    await expect(p.getByRole("main").getByRole("listitem").first()).toContainText(longTitle, WAIT);
    await expectNoOverflow(p, "queue");
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  } finally {
    await sql`delete from songs where title = ${longSong}`;
    await sql.end();
    await phone.context.close();
  }
});
