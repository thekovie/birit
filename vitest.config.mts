import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    // Services read the validated environment; tests point it at the integration database.
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://birit@localhost:5434/birit_test",
      APP_URL: "http://localhost:3000",
      ADMIN_TOKEN: "test-admin-token-0123456789abcdef0123",
      NEW_ROOMS_PER_HOUR: "1000",
      JOINS_PER_10_MIN: "1000",
    },
    // Integration tests share one Postgres database and truncate it between tests.
    fileParallelism: false,
    coverage: { provider: "v8", include: ["src/server/**", "src/lib/**", "src/env.ts"] },
  },
});
