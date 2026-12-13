import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { createParty, joinParty, newPhone, partyTab, reserveSong } from "./support/helpers";

const WAIT = { timeout: 15_000 };
const SAMPLES = 10;
const SONGS = ["latencyaa01", "latencyaa02", "latencyaa03"];

/** Host moves a song to "play next"; time until the guest's Queue shows it first. Same machine, so Date.now() is shared. Localhost only. */
test("host action to guest render latency (median and p95 of 10)", async ({ page: host, browser }) => {
  test.setTimeout(120_000);
  const { code } = await createParty(host, "Ate Joy");
  const guest = await newPhone(browser);
  const g = guest.page;
  await joinParty(g, code, "Ben");
  for (const id of SONGS) await reserveSong(g, id);
  await partyTab(host, "Queue").click();
  await partyTab(g, "Queue").click();
  await expect(host.getByRole("main").getByRole("listitem").filter({ hasText: "Fixture Karaoke" })).toHaveCount(3, WAIT);

  const samples: number[] = [];
  let order = [...SONGS];
  for (let i = 0; i < SAMPLES; i++) {
    const id = order[order.length - 1];
    const title = `Fixture Karaoke ${id}`;
    // Armed before the click: resolves with the clock the moment the guest's first row shows the song.
    const seen = g.evaluate(
      (t) =>
        new Promise<number>((resolve, reject) => {
          const first = () => document.querySelector("main li")?.textContent?.includes(t);
          const done = () => first() && (observer.disconnect(), clearTimeout(timer), resolve(Date.now()));
          const observer = new MutationObserver(done);
          const timer = setTimeout(() => (observer.disconnect(), reject(new Error(`guest never showed ${t} first`))), 15_000);
          observer.observe(document.body, { subtree: true, childList: true, characterData: true });
          done();
        }),
      title,
    );
    await host.getByRole("button", { name: `Options for ${title}` }).click();
    const play = host.getByRole("button", { name: "Play next" });
    await expect(play).toBeVisible(WAIT);
    // Clock read in the page at the instant of the click, so Playwright's own click overhead is not counted.
    const start = await play.evaluate((button) => {
      const t = Date.now();
      (button as HTMLElement).click();
      return t;
    });
    samples.push((await seen) - start);
    order = [id, ...order.slice(0, -1)];
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const median = (sorted[SAMPLES / 2 - 1] + sorted[SAMPLES / 2]) / 2;
  const p95 = sorted[Math.ceil(SAMPLES * 0.95) - 1];
  console.log("LATENCY", JSON.stringify({ samples, medianMs: median, p95Ms: p95 }));
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/latency.json", JSON.stringify({ unit: "ms", n: SAMPLES, medianMs: median, p95Ms: p95, samples }, null, 2));
  await guest.context.close();
});
