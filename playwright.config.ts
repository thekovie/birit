import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3110);
const OEMBED_PORT = PORT + 1;
// `??=` writes it back to process.env so e2e/admin.spec.ts signs in with the same token the server got.
const ADMIN_TOKEN = (process.env.E2E_ADMIN_TOKEN ??= "e2e-admin-token-0123456789abcdef0123456789");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Blocked by default so caching never leaks between specs; e2e/pwa.spec.ts opts in.
    serviceWorkers: "block",
  },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: "node e2e/support/oembed-stub.mjs",
      url: `http://localhost:${OEMBED_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      env: { OEMBED_STUB_PORT: String(OEMBED_PORT) },
    },
    {
    command: `pnpm build && pnpm start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      NEXT_MANUAL_SIG_HANDLE: "1",
      OEMBED_URL: `http://localhost:${OEMBED_PORT}/oembed`,
      APP_URL: `http://localhost:${PORT}`,
      ADMIN_TOKEN,
      NEW_ROOMS_PER_HOUR: "1000",
      JOINS_PER_10_MIN: "1000",
      // Turnstile test keys with the bot check fully wired, but the widget (e2e/support/turnstile-stub.ts) and siteverify are
      // local stubs: live Cloudflare calls made party creation flaky.
      TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
      TURNSTILE_SITEVERIFY_URL: `http://localhost:${OEMBED_PORT}/siteverify`,
      DATABASE_URL: process.env.DATABASE_URL ?? "postgres://birit@localhost:5434/birit",
    },
  },
  ],
});
