import type { BrowserContext } from "@playwright/test";

// A fake window.turnstile: reset() answers with a token the way the real invisible widget does, without loading Cloudflare.
const SCRIPT = `
window.turnstile = {
  render(_el, options) { window.__turnstile = options; return "stub-widget"; },
  reset() { setTimeout(() => window.__turnstile && window.__turnstile.callback("XXXX.DUMMY.TOKEN.XXXX"), 0); },
  remove() {},
};
`;

export async function stubTurnstile(context: BrowserContext) {
  await context.route(/^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/, (route) => route.fulfill({ contentType: "text/javascript", body: SCRIPT }));
}
