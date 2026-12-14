import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];

/** WCAG 2.2 AA axe pass over the page in light and dark; zero violations expected. Leaves the page on its default colour scheme. */
export async function axeClean(page: Page, label = "page") {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const message = violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `  ${n.target.join(" ")}\n  ${n.failureSummary}`).join("\n")}`).join("\n\n");
    expect(violations, `axe ${label} (${colorScheme})\n${message}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}

/** No sideways scroll: the page is no wider than the viewport. A failure names the widest offenders. */
export async function expectNoOverflow(page: Page, label = "page") {
  const { scrollWidth, clientWidth, wide } = await page.evaluate(() => {
    const clientWidth = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("body *")]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0)
      .slice(0, 6)
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)} "${(e.textContent ?? "").slice(0, 30)}"`);
    // The room scrolls inside <main>, so sideways overflow there never shows in the document width.
    const main = document.querySelector("main");
    const mainWidth = main ? main.scrollWidth - main.clientWidth : 0;
    return { scrollWidth: document.documentElement.scrollWidth + mainWidth, clientWidth, wide };
  });
  expect(scrollWidth, `${label} overflows sideways: ${wide.join(" | ")}`).toBeLessThanOrEqual(clientWidth);
}
