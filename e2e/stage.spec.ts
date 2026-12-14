import { expect, test } from "@playwright/test";
import { axeClean } from "./support/a11y";
import { connectStage, createParty, joinParty, newPhone, reserveSong as reserve } from "./support/helpers";
import { ytCalls, ytCallsOf, ytEnd, ytError, ytHold, ytLoads } from "./support/yt-stub";

const WAIT = { timeout: 15_000 };
const SONG_A = "aaaaaaaaaaa";
const SONG_B = "bbbbbbbbbbb";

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
  await expect(host.getByRole("slider", { name: "Song position" })).toBeVisible(WAIT);
  await axeClean(s, "stage playing");
  const noOverflow = await s.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth);
  expect(noOverflow, "stage fits 1280x720").toBe(true);

  // Pause, Resume, Restart from the host card.
  await host.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(s.getByText("⏸ Paused")).toBeVisible(WAIT);
  await host.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(s.getByText("⏸ Paused")).toHaveCount(0, WAIT);
  await host.getByRole("button", { name: "Restart" }).click();
  // Restart is a seek on the playing video: no reload, no Loading screen.
  await expect.poll(async () => (await ytCallsOf(s, "seekTo")).length, { timeout: 20_000 }).toBe(1);
  expect((await ytCallsOf(s, "seekTo"))[0]).toEqual(["seekTo", 0, true]);
  expect(await ytLoads(s)).toEqual([SONG_A]);

  // The song ends: the next singer is called.
  await ytEnd(s);
  await expect.poll(async () => (await ytLoads(s)).includes(SONG_B), { timeout: 30_000 }).toBe(true);
  expect((await ytCalls(s)).every((c) => ["create", "loadVideoById", "playVideo", "pauseVideo", "stopVideo", "seekTo", "setVolume", "getVolume", "mute", "unMute", "isMuted"].includes(String(c[0])))).toBe(true);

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

test("host seek, volume and mute reach the player; restart seeks; the player is chrome-free; a stage reload resumes near the song position", async ({ page: host, browser }) => {
  test.setTimeout(120_000);
  const { code } = await createParty(host, "Ate Joy");
  const guest = await newPhone(browser);
  await joinParty(guest.page, code, "Kuya Ben");
  const stage = await connectStage(host, browser);
  const s = stage.page;
  // A Mix link reserves just the one video.
  await reserve(guest.page, SONG_A, "?list=RDaaaaaaaaaaa&start_radio=1");
  await expect.poll(() => ytLoads(s), { timeout: 20_000 }).toEqual([SONG_A]);
  expect((await ytCallsOf(s, "create"))[0][1]).toMatchObject({ controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, enablejsapi: 1 });

  const seek = host.getByRole("slider", { name: "Song position" });
  await expect(seek).toBeVisible(WAIT);
  await seek.focus();
  await seek.press("End");
  await expect.poll(async () => (await ytCallsOf(s, "seekTo")).map((c) => c[1]), { timeout: 15_000 }).toContain(179);
  const volume = host.getByRole("slider", { name: "Volume" });
  await volume.focus();
  await volume.press("Home");
  await expect.poll(async () => (await ytCallsOf(s, "setVolume")).map((c) => c[1]), { timeout: 15_000 }).toContain(0);
  await host.getByRole("button", { name: "Mute" }).click();
  await expect(host.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true", WAIT);
  await expect.poll(async () => (await ytCallsOf(s, "mute")).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await host.getByRole("button", { name: "Mute" }).click();
  await expect.poll(async () => (await ytCallsOf(s, "unMute")).length, { timeout: 15_000 }).toBeGreaterThan(0);

  // Reload the stage mid-song: it resumes from the server's position, backed off a few seconds and clear of the end.
  await s.reload();
  await s.getByRole("button", { name: "Start the stage" }).click();
  await expect.poll(async () => (await ytCallsOf(s, "loadVideoById")).length, { timeout: 20_000 }).toBe(1);
  const start = (await ytCallsOf(s, "loadVideoById"))[0][2] as number;
  expect(start).toBeGreaterThanOrEqual(170);
  expect(start).toBeLessThanOrEqual(172);
  await guest.context.close();
  await stage.context.close();
});

test("stage keys: Space pauses and resumes, N twice skips", async ({ page: host, browser }) => {
  test.setTimeout(90_000);
  await createParty(host, "Ate Joy");
  const stage = await connectStage(host, browser);
  const s = stage.page;
  await reserve(host, SONG_A);
  await expect.poll(() => ytLoads(s), { timeout: 20_000 }).toEqual([SONG_A]);
  await expect(host.getByRole("button", { name: "Pause", exact: true })).toBeEnabled(WAIT);
  await s.keyboard.press("Space");
  await expect(host.getByRole("button", { name: "Resume", exact: true })).toBeVisible(WAIT);
  await s.keyboard.press("Space");
  await expect(host.getByRole("button", { name: "Pause", exact: true })).toBeVisible(WAIT);
  await s.keyboard.press("n");
  await expect(s.getByText("Press N again to skip")).toBeVisible(WAIT);
  await s.keyboard.press("n");
  await expect(s.getByText("WHO’S SINGING NEXT?")).toBeVisible(WAIT);
  await stage.context.close();
});

test("a stage configuration error (153) holds the queue until the host skips", async ({ page: host, browser }) => {
  test.setTimeout(90_000);
  await createParty(host, "Ate Joy");
  const stage = await connectStage(host, browser);
  const s = stage.page;
  await reserve(host, SONG_A);
  await reserve(host, SONG_B);
  await expect.poll(() => ytLoads(s), { timeout: 20_000 }).toEqual([SONG_A]);
  await ytError(s, 153);
  await expect(host.getByText("Stage configuration problem")).toBeVisible(WAIT);
  await expect(s.getByRole("heading", { name: "Hang on" })).toBeVisible(WAIT);
  expect(await ytLoads(s)).toEqual([SONG_A]);
  await host.getByRole("button", { name: "Skip" }).click();
  await expect.poll(() => ytLoads(s), { timeout: 30_000 }).toEqual([SONG_A, SONG_B]);
  await stage.context.close();
});

test("a player that never starts shows a stage problem, then recovers", async ({ page: host, browser }) => {
  test.setTimeout(120_000);
  await createParty(host, "Ate Joy");
  const stage = await connectStage(host, browser, { holdPlayer: true });
  await expect(host.getByText("Stage can’t load YouTube")).toBeVisible({ timeout: 30_000 });
  await ytHold(stage.page, false);
  await expect(host.getByText("Stage can’t load YouTube")).toHaveCount(0, { timeout: 40_000 });
  await stage.context.close();
});
