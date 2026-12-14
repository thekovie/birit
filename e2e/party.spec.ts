import { expect, test } from "@playwright/test";
import { axeClean, expectNoOverflow } from "./support/a11y";
import { createParty, joinParty, newPhone, readRecoveryCode } from "./support/helpers";
import { stubTurnstile } from "./support/turnstile-stub";

test("host creates a party, guests join, identity survives reload and recovery", async ({ page, browser }) => {
  const { roomId, code } = await createParty(page, "Ate Joy", "Birthday ni Lola");
  await expect(page.getByRole("heading", { level: 1, name: "Birthday ni Lola" })).toBeVisible();
  await expect(page.getByText("No stage connected")).toBeVisible();
  await expect(page.getByText("Save your recovery code")).toBeVisible();

  const guest = await newPhone(browser);
  await joinParty(guest.page, code, "Kuya Ben");
  const guestCode = await readRecoveryCode(guest.page);
  expect(guestCode).toMatch(/^[0-9A-Z]{8}$/);

  // Host sees the guest on the Guests tab, live, without reloading.
  await expect(page.getByTestId("presence")).toHaveText("2 here", { timeout: 15_000 });
  await page.getByRole("navigation", { name: "Party" }).getByRole("button", { name: "Guests" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Kuya Ben" })).toContainText("No reservations");

  // A guest has no host controls.
  await expect(guest.page.getByRole("button", { name: "Invite" })).toHaveCount(0);
  await expect(guest.page.getByRole("button", { name: /Remove/ })).toHaveCount(0);

  // Reload keeps identity.
  await guest.page.reload();
  await expect(guest.page.getByRole("listitem").filter({ hasText: "Kuya Ben" })).toContainText("(you)");

  // A second guest with the same name is a different person.
  const twin = await newPhone(browser);
  await joinParty(twin.page, code, "Kuya Ben");
  await expect(page.getByRole("listitem").filter({ hasText: "Kuya Ben" })).toHaveCount(2, { timeout: 15_000 });
  await expect(twin.page.getByRole("listitem").filter({ hasText: "(you)" })).toHaveCount(1);

  // The menu shows the recovery code again.
  await guest.page.getByRole("button", { name: "Menu" }).click();
  await expect(guest.page.getByText("Recovery code").first()).toBeVisible();
  await guest.page.keyboard.press("Escape");

  // Recovery in a fresh context restores the seat, and the old phone loses it.
  const fresh = await newPhone(browser);
  await fresh.page.goto(`/i/${code}`);
  await fresh.page.getByText("Recover your session").click();
  await fresh.page.getByLabel("Recovery code").fill(guestCode.toLowerCase());
  await fresh.page.getByRole("button", { name: "Recover my seat" }).click();
  await expect(fresh.page).toHaveURL(new RegExp(`/p/${roomId}$`));
  await expect(fresh.page.getByRole("listitem").filter({ hasText: "(you)" })).toContainText("Kuya Ben");
  await guest.page.reload();
  await expect(guest.page.getByRole("heading", { name: "You’re not in this party" })).toBeVisible();

  // Host removes a guest.
  await page.getByRole("button", { name: "Remove Kuya Ben" }).first().click();
  const confirm = page.getByRole("group", { name: "Remove Kuya Ben from the party?" });
  await expect(confirm.getByRole("checkbox")).toBeChecked();
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Kuya Ben" })).toHaveCount(1, { timeout: 15_000 });
  await Promise.all([guest.context, twin.context, fresh.context].map((c) => c.close()));
});

test("pages are accessible and fit a 320px phone", async ({ page, browser }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Start a party" })).toBeInViewport();
  await expectNoOverflow(page, "landing");
  await axeClean(page, "landing");

  await stubTurnstile(page.context());
  await page.goto("/new");
  await page.locator("summary").click();
  await expectNoOverflow(page, "create");
  await axeClean(page, "create");

  await page.getByLabel("Your name").fill("Ate Joy");
  await page.getByRole("button", { name: "Start the party" }).click();
  await expect(page).toHaveURL(/\/p\//, { timeout: 20_000 });
  await expect(page.getByText("No stage connected")).toBeVisible();
  const code = (await page.getByTestId("room-code").textContent())!.trim();
  await expectNoOverflow(page, "room");
  await axeClean(page, "room");

  const guest = await newPhone(browser);
  await guest.page.setViewportSize({ width: 320, height: 640 });
  await guest.page.goto(`/i/${code}`);
  await expect(guest.page.getByText("You’re invited to")).toBeVisible();
  await expectNoOverflow(guest.page, "join");
  await axeClean(guest.page, "join");
  await guest.context.close();
});

test("stage test page loads the player after Start", async ({ page }) => {
  await page.goto("/stage-poc");
  await expect(page.getByRole("heading", { name: "Stage test" })).toBeVisible();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("poc-log")).toContainText("loading player script");
  // The CSP on /stage* must not block the YouTube script: a violation would surface as a console error.
  const response = await page.request.get("/stage-poc");
  expect(response.headers()["content-security-policy"]).toContain("https://www.youtube.com/iframe_api");
  expect((await page.request.get("/")).headers()["content-security-policy"]).not.toContain("youtube.com");
});
