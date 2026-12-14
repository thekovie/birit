import { expect, type Browser, type Page } from "@playwright/test";
import { stubTurnstile } from "./turnstile-stub";
import { stubYouTube } from "./yt-stub";

const WAIT = { timeout: 15_000 };

/** A tab in the bottom bar (the Guests tab carries a badge, so match the start of the name). */
export const partyTab = (page: Page, name: string) => page.getByRole("navigation", { name: "Party" }).getByRole("button", { name: new RegExp(`^${name}`) });

/** Pastes a YouTube link in the Songbook and reserves it; ends on Home. `suffix` rides on the URL (e.g. a Mix list). */
export async function reserveSong(page: Page, id: string, suffix = "") {
  await partyTab(page, "Songbook").click();
  await page.getByRole("button", { name: "Paste a YouTube link" }).click();
  await page.getByLabel("YouTube video link").fill(`https://youtu.be/${id}${suffix}`);
  await expect(page.getByText(`Fixture Karaoke ${id}`)).toBeVisible(WAIT);
  await page.getByRole("button", { name: "Reserve song" }).click();
  await expect(page.getByRole("status").filter({ hasText: "reserved" })).toBeVisible(WAIT);
  await partyTab(page, "Home").click();
}

/** Fresh browser context = a different phone with its own cookies and storage. */
export async function newPhone(browser: Browser, device: object = {}) {
  const context = await browser.newContext(device);
  return { context, page: await context.newPage() };
}

/** Host creates a party from the landing page; returns once the room is open. */
export async function createParty(page: Page, hostName = "Ate Joy", partyName?: string) {
  await stubTurnstile(page.context());
  await page.goto("/");
  await page.getByRole("link", { name: "Start a party" }).click();
  await page.getByLabel("Your name").fill(hostName);
  if (partyName) await page.getByLabel(/Party name/).fill(partyName);
  await page.getByRole("button", { name: "Start the party" }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  return {
    roomId: page.url().split("/p/")[1],
    code: (await page.getByTestId("room-code").textContent())!.trim(),
  };
}

/** The recovery code in the one-time card (dashes removed). */
export async function readRecoveryCode(page: Page): Promise<string> {
  const text = await page.locator("section[aria-labelledby=recovery-title] [aria-hidden=true]").filter({ hasText: "-" }).first().textContent();
  return text!.replace(/-/g, "").trim();
}

export async function joinParty(page: Page, code: string, name: string) {
  await page.goto(`/i/${code}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
}

/** Host pairs a fresh 1280x720 stage and taps Start. */
export async function connectStage(host: Page, browser: Browser, options: { holdPlayer?: boolean } = {}) {
  await host.getByRole("button", { name: "Connect a stage" }).click();
  const code = host.getByTestId("pairing-code").locator("[aria-hidden]");
  await expect(code).toHaveText(/^\d{3} \d{3}$/, WAIT);
  const digits = (await code.textContent())!.replace(" ", "");
  const stage = await newPhone(browser, { viewport: { width: 1280, height: 720 } });
  await stubYouTube(stage.context);
  if (options.holdPlayer) await stage.context.addInitScript("window.__ytHold = true");
  await stage.page.goto("/stage");
  await stage.page.getByLabel(/code from the host/).fill(digits);
  await stage.page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(stage.page).toHaveURL(/\/stage\/[0-9a-f-]{36}$/, WAIT);
  await expect(host.getByRole("button", { name: "Connect a stage" })).toHaveCount(0, WAIT);
  await stage.page.getByRole("button", { name: "Start the stage" }).click();
  await expect(stage.page.getByTestId("stage-qr")).toBeVisible(WAIT);
  return stage;
}
