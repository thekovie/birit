import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3110);
const OEMBED_PORT = PORT + 1;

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
      NEW_ROOMS_PER_HOUR: "1000",
      JOINS_PER_10_MIN: "1000",
      // Cloudflare's published Turnstile test keys: the real widget and server check run, and always pass.
      TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
      DATABASE_URL: process.env.DATABASE_URL ?? "postgres://birit@localhost:5434/birit",
    },
  },
  ],
});
