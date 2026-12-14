import { expect, test } from "@playwright/test";
import { stubTurnstile } from "./support/turnstile-stub";

test.use({ serviceWorkers: "allow" });

test("the service worker registers, and /sw.js is always revalidated", async ({ page, request }) => {
  await stubTurnstile(page.context());
  await page.goto("/new");
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe("/");

  const res = await request.get("/sw.js");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/javascript");
  expect(res.headers()["cache-control"]).toBe("no-cache");
});
