import { expect, test, type Browser, type Page } from "@playwright/test";
import { axeClean } from "./support/a11y";
import { createParty, joinParty, newPhone } from "./support/helpers";
import { stubYouTube, ytCalls, ytEnd, ytError, ytLoads } from "./support/yt-stub";

const WAIT = { timeout: 15_000 };
const SONG_A = "aaaaaaaaaaa";
const SONG_B = "bbbbbbbbbbb";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Party" }).getByRole("button", { name, exact: true });

async function reserve(page: Page, id: string) {
  await tab(page, "Songbook").click();
  await page.getByRole("button", { name: "Paste a YouTube link" }).click();
  await page.getByLabel("YouTube video link").fill(`https://youtu.be/${id}`);
  await expect(page.getByText(`Fixture Karaoke ${id}`)).toBeVisible(WAIT);
  await page.getByRole("button", { name: "Reserve song" }).click();
  await expect(page.getByRole("status").filter({ hasText: "reserved" })).toBeVisible(WAIT);
  await tab(page, "Home").click();
}

/** Host pairs a fresh 1280x720 stage and taps Start. */
async function connectStage(host: Page, browser: Browser) {
  await host.getByRole("button", { name: "Connect a stage" }).click();
  const code = host.getByTestId("pairing-code").locator("[aria-hidden]");
  await expect(code).toHaveText(/^\d{3} \d{3}$/, WAIT);
  const digits = (await code.textContent())!.replace(" ", "");
  const stage = await newPhone(browser, { viewport: { width: 1280, height: 720 } });
  await stubYouTube(stage.context);
  await stage.page.goto("/stage");
  await stage.page.getByLabel(/code from the host/).fill(digits);
  await stage.page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(stage.page).toHaveURL(/\/stage\/[0-9a-f-]{36}$/, WAIT);
  await expect(host.getByRole("button", { name: "Connect a stage" })).toHaveCount(0, WAIT);
  await stage.page.getByRole("button", { name: "Start the stage" }).click();
  await expect(stage.page.getByTestId("stage-qr")).toBeVisible(WAIT);
  return stage;
}

test("pair, reserve, transition, play, ended, next; host controls; failure; stage layout", async ({ page: host, browser }) => {
  test.setTimeout(150_000);
  const { code } = await createParty(host, "Ate Joy", "Videoke ni Lola");
  const guest = await newPhone(browser);
  const g = guest.page;
  await joinParty(g, code, "Kuya Ben");
  await expect(g.getByText("No one’s singing yet")).toBeVisible(WAIT);

  const stage = await connectStage(host, browser);
  const s = stage.page;
  await expect(s.getByText("WHO’S SINGING NEXT?")).toBeVisible();
  await axeClean(s, "stage idle");

  await reserve(g, SONG_A);
  await reserve(host, SONG_B);

  // Transition screen, then the video loads (only ever loadVideoById).
  await expect(s.getByText("Get your microphone ready!")).toBeVisible(WAIT);
  await expect(s.getByTestId("stage-name")).toHaveText(/kuya ben/i);
  await axeClean(s, "stage transition");
  await expect.poll(() => ytLoads(s), { timeout: 20_000 }).toEqual([SONG_A]);
  await expect(s.getByText("NOW SINGING", { exact: true })).toBeVisible(WAIT);
  await expect(s.getByText("UP NEXT", { exact: true })).toBeVisible();
  await expect(g.getByText("You’re singing now!")).toBeVisible(WAIT);
  await expect(host.getByRole("progressbar", { name: "Song progress" })).toBeVisible(WAIT);
  await axeClean(s, "stage playing");
  const noOverflow = await s.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth);
  expect(noOverflow, "stage fits 1280x720").toBe(true);

  // Pause, Resume, Restart from the host card.
  await host.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(s.getByText("⏸ Paused")).toBeVisible(WAIT);
  await host.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(s.getByText("⏸ Paused")).toHaveCount(0, WAIT);
  await host.getByRole("button", { name: "Restart" }).click();
  await expect.poll(async () => (await ytLoads(s)).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  // The song ends: the next singer is called.
  await ytEnd(s);
  await expect.poll(async () => (await ytLoads(s)).includes(SONG_B), { timeout: 30_000 }).toBe(true);
  expect((await ytCalls(s)).every((c) => ["create", "loadVideoById", "playVideo", "pauseVideo", "stopVideo"].includes(String(c[0])))).toBe(true);

  // A removed video (150): host sees Needs attention, the singer sees the strip on every tab.
  await reserve(g, "ccccccccccc");
  await expect(s.getByText("NOW SINGING", { exact: true })).toBeVisible(WAIT);
  await ytEnd(s);
  await expect.poll(async () => (await ytLoads(s)).includes("ccccccccccc"), { timeout: 30_000 }).toBe(true);
  await ytError(s, 150);
  await expect(s.getByRole("heading", { name: "THIS VIDEO COULDN’T PLAY" })).toBeVisible(WAIT);
  await expect(g.getByTestId("failed-strip")).toContainText("Your video couldn’t play", WAIT);
  await expect(host.getByTestId("failed-strip")).toContainText("1 song needs attention", WAIT);
  await host.getByTestId("failed-strip").getByRole("button", { name: "View" }).click();
  await expect(host.getByRole("heading", { name: "NEEDS ATTENTION" })).toBeVisible(WAIT);
  const row = host.locator("#needs-attention li").first();
  await expect(row.locator("span.line-clamp-2")).toBeVisible(WAIT);
  expect((await row.locator("span.line-clamp-2").boundingBox())!.width).toBeGreaterThan(80);
  await host.getByRole("button", { name: "Drop" }).click();
  await expect(host.getByTestId("failed-strip")).toHaveCount(0, WAIT);

  // Closing the host phone mid-song changes nothing: the stage reports the end by itself.
  await reserve(g, "ddddddddddd");
  await expect.poll(async () => (await ytLoads(s)).includes("ddddddddddd"), { timeout: 30_000 }).toBe(true);
  await host.context().close();
  await ytEnd(s);
  await expect(s.getByText("WHO’S SINGING NEXT?")).toBeVisible({ timeout: 30_000 });
  await guest.context.close();
  await stage.context.close();
});

test("host Skip moves the stage to the next singer", async ({ page: host, browser }) => {
  test.setTimeout(90_000);
  const { code } = await createParty(host, "Ate Joy");
  const guest = await newPhone(browser);
  await joinParty(guest.page, code, "Kuya Ben");
  const stage = await connectStage(host, browser);
  await reserve(guest.page, SONG_A);
  await reserve(host, SONG_B);
  await expect.poll(() => ytLoads(stage.page), { timeout: 20_000 }).toEqual([SONG_A]);
  await host.getByRole("button", { name: "Skip" }).click();
  await expect.poll(() => ytLoads(stage.page), { timeout: 30_000 }).toEqual([SONG_A, SONG_B]);
  await guest.context.close();
  await stage.context.close();
});
