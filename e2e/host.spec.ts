import { expect, test, type Page } from "@playwright/test";
import { axeClean, expectNoOverflow } from "./support/a11y";
import { connectStage, createParty, joinParty, newPhone, readRecoveryCode } from "./support/helpers";

const WAIT = { timeout: 15_000 };
const PHONE_320 = { width: 320, height: 640 };
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Party" }).getByRole("button", { name: new RegExp(`^${name}`) });

async function openSettings(host: Page) {
  await host.getByRole("button", { name: "Menu" }).click();
  await host.getByRole("button", { name: "Party settings" }).click();
  await expect(host.getByRole("heading", { name: "Party settings" })).toBeVisible();
}

test("host approves, rejects, locks and ends the party; guests see why", async ({ page: host, browser }) => {
  test.setTimeout(120_000);
  await host.setViewportSize(PHONE_320);
  const { roomId, code } = await createParty(host, "Ate Joy", "Approval night");

  // Settings: approval on, checked at 320.
  await openSettings(host);
  const approval = host.getByRole("switch", { name: "Ask me before guests join" });
  await expect(approval).toHaveAttribute("aria-checked", "false");
  await approval.click();
  await expect(approval).toHaveAttribute("aria-checked", "true", WAIT);
  await expectNoOverflow(host, "settings");
  await axeClean(host, "settings");
  await host.keyboard.press("Escape");

  // Two guests wait; the Guests tab badge counts them.
  const ana = await newPhone(browser);
  await joinParty(ana.page, code, "Ana");
  await expect(ana.page.getByText("Waiting for the host")).toBeVisible();
  const luis = await newPhone(browser);
  await luis.page.setViewportSize(PHONE_320);
  await joinParty(luis.page, code, "Luís");
  await expect(host.getByTestId("pending-badge")).toHaveText("2", WAIT);

  await tab(host, "Guests").click();
  await expect(host.getByText("Pending approval (2)")).toBeVisible();
  await expectNoOverflow(host, "guests tab");
  await axeClean(host, "guests tab");

  // Search folds case and accents.
  await host.getByLabel("Search participants").fill("LUIS");
  await expect(host.getByRole("button", { name: "Approve Ana" })).toHaveCount(0);
  await expect(host.getByRole("button", { name: "Approve Luís" })).toBeVisible();
  await host.getByLabel("Search participants").fill("");

  // Approve lets Ana in, live.
  await host.getByRole("button", { name: "Approve Ana" }).click();
  await expect(ana.page.getByText("Waiting for the host")).toHaveCount(0, WAIT);
  await expect(ana.page.getByRole("navigation", { name: "Party" })).toBeVisible();

  // Reject: a confirm offers a new invite code (ticked); Luís sees why, even after a reload.
  await host.getByRole("button", { name: "Reject Luís" }).click();
  const rejectGroup = host.getByRole("group", { name: "Turn Luís away?" });
  await expect(rejectGroup.getByRole("checkbox")).toBeChecked();
  await rejectGroup.getByRole("checkbox").uncheck();
  await rejectGroup.getByRole("button", { name: "Reject" }).click();
  await expect(luis.page.getByRole("heading", { name: "The host didn’t let you in" })).toBeVisible(WAIT);
  await luis.page.reload();
  await expect(luis.page.getByRole("heading", { name: "The host didn’t let you in" })).toBeVisible();
  await expectNoOverflow(luis.page, "rejected");
  await axeClean(luis.page, "rejected");
  await expect(host.getByText("Pending approval")).toHaveCount(0);
  await expect(host.getByText("Connected participants (2)")).toBeVisible();

  // Lock blocks a new join.
  await host.getByRole("button", { name: "Lock room" }).click();
  await expect(host.getByText("Locked — new guests can’t join")).toBeVisible(WAIT);
  const late = await newPhone(browser);
  await late.page.goto(`/i/${code}`);
  await expect(late.page.getByText("The host has locked this party for now.")).toBeVisible();
  await expect(late.page.getByRole("button", { name: "Join", exact: true })).toBeDisabled();

  // Menu at 320.
  await host.getByRole("button", { name: "Menu" }).click();
  await expect(host.getByText("Host recovery code — keep it private")).toBeVisible();
  await expectNoOverflow(host, "menu");
  await axeClean(host, "menu");

  // End party: confirm, then everyone sees it has ended.
  await host.getByRole("button", { name: "End party" }).click();
  await host.getByRole("group", { name: "End the party?" }).getByRole("button", { name: "End party" }).click();
  await expect(host.getByRole("heading", { name: "This party has ended" })).toBeVisible(WAIT);
  await expect(host.getByRole("link", { name: "Start a new party" })).toBeVisible();
  await expect(ana.page.getByRole("heading", { name: "This party has ended" })).toBeVisible(WAIT);
  await ana.page.setViewportSize(PHONE_320);
  await ana.page.goto(`/p/${roomId}`);
  await expect(ana.page.getByRole("link", { name: "Start your own party" })).toBeVisible();
  await expectNoOverflow(ana.page, "ended");
  await axeClean(ana.page, "ended");
  await Promise.all([ana, luis, late].map((p) => p.context.close()));
});

test("host disconnects the stage and ends the party; host recovers on a new phone", async ({ page: host, browser }) => {
  test.setTimeout(120_000);
  const { code } = await createParty(host, "Ate Joy", "Stage night");
  const hostCode = await readRecoveryCode(host);

  // Disconnect: the TV says so and offers to connect again.
  let stage = await connectStage(host, browser);
  await host.getByRole("button", { name: "Menu" }).click();
  await expect(host.getByText("Stage: Connected")).toBeVisible();
  await host.getByRole("button", { name: "Disconnect" }).click();
  await host.getByRole("group", { name: "Disconnect the stage?" }).getByRole("button", { name: "Disconnect" }).click();
  await expect(stage.page.getByText("Disconnected by the host")).toBeVisible(WAIT);
  await expect(stage.page.getByRole("link", { name: "Connect again" })).toHaveAttribute("href", "/stage");
  await axeClean(stage.page, "stage disconnected");
  await expect(host.getByText("Stage: Not connected")).toBeVisible(WAIT);
  await host.keyboard.press("Escape");
  await stage.context.close();

  // Host recovery from a fresh phone keeps host powers.
  const fresh = await newPhone(browser);
  await fresh.page.goto(`/i/${code}`);
  await fresh.page.getByText("Recover your session").click();
  await fresh.page.getByLabel("Recovery code").fill(hostCode);
  await fresh.page.getByRole("button", { name: "Recover my seat" }).click();
  await expect(fresh.page.getByRole("navigation", { name: "Party" }).getByRole("button", { name: "Guests" })).toBeVisible(WAIT);
  const newHost = fresh.page;

  // End party with a stage connected: the TV shows its closed screen.
  stage = await connectStage(newHost, browser);
  await newHost.getByRole("button", { name: "Menu" }).click();
  await newHost.getByRole("button", { name: "End party" }).click();
  await newHost.getByRole("group", { name: "End the party?" }).getByRole("button", { name: "End party" }).click();
  await expect(stage.page.getByText("This party has ended. Salamat!")).toBeVisible(WAIT);
  await expect(newHost.getByRole("heading", { name: "This party has ended" })).toBeVisible(WAIT);
  await Promise.all([stage.context.close(), fresh.context.close()]);
});
