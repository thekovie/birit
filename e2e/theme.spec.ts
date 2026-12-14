import { expect, test } from "@playwright/test";
import { createParty } from "./support/helpers";

const WAIT = { timeout: 15_000 };

test("the stage stays dark when the phone asks for light", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/stage", WAIT);
  await expect(page.getByRole("heading", { name: "Connect this screen to a party" })).toBeVisible(WAIT);
  const look = await page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.body.firstElementChild!).color, scheme: getComputedStyle(document.documentElement).colorScheme }));
  expect(look.body).toBe("rgb(12, 14, 12)");
  expect(look.scheme).toBe("dark");
  expect(await page.locator('meta[name="theme-color"]').first().getAttribute("content")).toBe("#0c0e0c");
});

test("the menu theme choice is saved and applied, and the page follows the system until chosen", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await createParty(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  await page.getByRole("button", { name: "Menu" }).click();
  const group = page.getByRole("radiogroup", { name: "Theme" });
  await expect(group.getByRole("radio", { name: "System" })).toBeChecked(WAIT);
  await group.getByText("Dark", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", WAIT);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor), WAIT).toBe("rgb(20, 23, 20)");
  await page.reload(WAIT);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", WAIT);
  expect(await page.locator('meta[name="theme-color"]').first().getAttribute("content")).toBe("#141714");
});
