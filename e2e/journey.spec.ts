import { expect, test, type Page } from "@playwright/test";
import { axeClean } from "./support/a11y";
import { connectStage, createParty, joinParty, newPhone, partyTab, reserveSong } from "./support/helpers";
import { ytEnd, ytError, ytLoads } from "./support/yt-stub";

// Brief §25 Definition of done 1-20 in one run. Approve/reject/lock/end/disconnect/recovery live in host.spec.ts;
// steps 8-9 (finding a video on YouTube) happen outside the app and stay on the manual checklist.
const WAIT = { timeout: 15_000 };
const SLOW = { timeout: 30_000 };
const A1 = "aaaaaaaaaa1";
const A2 = "aaaaaaaaaa2";
const M1 = "mmmmmmmmmm1";
const B1 = "bbbbbbbbbb1";
const rows = (page: Page) => page.getByRole("main").getByRole("listitem").filter({ hasText: "Fixture Karaoke" });

test("the whole party: create, pair, join, reserve, fair rotation, play, control, fail, idle", async ({ page: host, browser }) => {
  test.setTimeout(240_000);

  // 1-2: the host opens the app and creates a room.
  const { code } = await createParty(host, "Ate Joy", "Videoke ni Lola");

  // 3-5: the laptop is paired as the stage and shows the invite QR.
  const stage = await connectStage(host, browser);
  const s = stage.page;
  await expect(s.getByText("WHO’S SINGING NEXT?")).toBeVisible(WAIT);

  // 6-7: three guests join by code with only a name; two of them share it.
  const ben = await newPhone(browser);
  const mia = await newPhone(browser);
  const twin = await newPhone(browser);
  await joinParty(ben.page, code, "Ben");
  await joinParty(mia.page, code, "Mia");
  await joinParty(twin.page, code, "Ben");
  await expect(host.getByTestId("presence")).toHaveText("4 here", WAIT);

  // 10-11: a Mix link is normalized to the single video, previewed, and reserved. 14-15: the first singer is announced and played.
  await reserveSong(ben.page, A1, "?list=RDaaaaaaaaaa1&start_radio=1");
  await expect(s.getByText("Get your microphone ready!")).toBeVisible(WAIT);
  await expect(s.getByTestId("stage-name")).toHaveText(/ben/i);
  await expect.poll(() => ytLoads(s), SLOW).toEqual([A1]);
  await expect(ben.page.getByText("You’re singing now!")).toBeVisible(WAIT);

  // 12-13: reservations reach every device, in fair-rotation order: Mia and the second Ben go before Ben's second song.
  await reserveSong(mia.page, M1);
  await reserveSong(twin.page, B1);
  await reserveSong(ben.page, A2);
  await partyTab(host, "Queue").click();
  await expect(rows(host)).toHaveCount(4, WAIT);
  await expect(rows(host).nth(1)).toContainText(M1);
  await expect(rows(host).nth(2)).toContainText(B1);
  await expect(rows(host).nth(3)).toContainText(A2);
  await expect(s.getByText("UP NEXT", { exact: true })).toBeVisible(WAIT);

  // Two guests named Ben stay separate: each only sees their own songs as "You".
  await partyTab(twin.page, "Queue").click();
  await expect(rows(twin.page)).toHaveCount(4, WAIT);
  await expect(rows(twin.page).filter({ hasText: B1 })).toContainText("You");
  await expect(rows(twin.page).filter({ hasText: A2 })).not.toContainText("You");
  await expect(twin.page.getByText("You’re singing now!")).toHaveCount(0);
  await axeClean(twin.page, "guest queue");

  // Refresh and leaving the page keep identity (R10).
  await ben.page.reload();
  await expect(ben.page.getByText("You’re singing now!")).toBeVisible(WAIT);
  await ben.page.goto("about:blank");
  await ben.page.goBack();
  await expect(ben.page.getByText("You’re singing now!")).toBeVisible(WAIT);
  await host.reload();
  await expect(partyTab(host, "Guests")).toBeVisible(WAIT);
  await expect(host.getByRole("button", { name: "Pause", exact: true })).toBeVisible(WAIT);

  // 16: the host pauses and resumes the stage from the phone.
  await host.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(s.getByText("⏸ Paused")).toBeVisible(WAIT);
  await host.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(s.getByText("⏸ Paused")).toHaveCount(0, WAIT);

  // 18: the song ends and the next reservation starts by itself.
  await ytEnd(s);
  await expect.poll(() => ytLoads(s), SLOW).toContain(M1);

  // The stage reloaded mid-song picks the current reservation up again.
  await s.reload();
  await s.getByRole("button", { name: "Start the stage" }).click();
  await expect.poll(() => ytLoads(s).catch(() => []), SLOW).toEqual([M1]);

  // 19: an unavailable video stops only itself; the party moves on.
  await ytEnd(s);
  await expect.poll(() => ytLoads(s), SLOW).toContain(B1);
  await ytError(s, 150);
  await expect(s.getByRole("heading", { name: "THIS VIDEO COULDN’T PLAY" })).toBeVisible(WAIT);
  await expect.poll(() => ytLoads(s), SLOW).toContain(A2);

  // 17 + R10: the host's phone goes away mid-song; the stage keeps playing and advances alone. 20: empty queue, idle screen.
  await host.context().close();
  await ytEnd(s);
  await expect(s.getByText("WHO’S SINGING NEXT?")).toBeVisible(SLOW);

  await Promise.all([ben.context.close(), mia.context.close(), twin.context.close(), stage.context.close()]);
});
