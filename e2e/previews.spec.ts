import { expect, test, type Page } from "@playwright/test";
import { createParty } from "./support/helpers";

const WAIT = { timeout: 15_000 };
const meta = (page: Page, key: string) => page.locator(`meta[property="${key}"], meta[name="${key}"]`).first().getAttribute("content", WAIT);

test("link previews: the landing page and an invite describe themselves, and a missing code stays generic", async ({ page, request }) => {
  await page.goto("/", WAIT);
  for (const key of ["og:title", "og:description", "og:image", "twitter:title"]) expect(await meta(page, key)).toBeTruthy();
  expect(await meta(page, "og:site_name")).toBe("Birit");
  expect(await meta(page, "twitter:card")).toBe("summary_large_image");
  const image = await request.get((await meta(page, "og:image"))!, WAIT);
  expect(image.headers()["content-type"]).toBe("image/png");

  const { code } = await createParty(page, "Ate Joy", "Birthday ni Lola");
  const guest = await page.context().browser()!.newContext();
  const invite = await guest.newPage();
  await invite.goto(`/i/${code}`, WAIT);
  expect(await meta(invite, "og:title")).toBe("Join Birthday ni Lola · Birit");
  expect((await meta(invite, "og:url"))!.endsWith(`/i/${code}`)).toBe(true);
  expect(await meta(invite, "og:description")).not.toMatch(/\d+ (person|people)/);
  expect(await invite.locator('meta[property="og:image"]').getAttribute("content")).toContain(`/i/${code}/opengraph-image`);
  const card = await request.get(`/i/${code}/opengraph-image`, WAIT);
  expect(card.headers()["content-type"]).toBe("image/png");

  // A missing code renders the not-found page, which is generic ("Join a party" or the root title), never a party name.
  await invite.goto("/i/ZZZZZZ", WAIT);
  expect(await meta(invite, "og:title")).toMatch(/Join a party|^Birit · /);
  await guest.close();
});
