import { expect, type Browser, type Page } from "@playwright/test";

/** Fresh browser context = a different phone with its own cookies and storage. */
export async function newPhone(browser: Browser, device: object = {}) {
  const context = await browser.newContext(device);
  return { context, page: await context.newPage() };
}

/** Host creates a party from the landing page; returns once the room is open. */
export async function createParty(page: Page, hostName = "Ate Joy", partyName?: string) {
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
