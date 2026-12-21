import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 5100);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // In CI a test that only passed on a retry still shows: the "github" reporter puts each
  // failed attempt and a run summary ("2 flaky") on the workflow run's page.
  reporter: process.env.CI ? [["line"], ["github"], ["html", { open: "never" }]] : "line",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    // No slide and fade animations (the app honours prefers-reduced-motion): Playwright waits
    // for an element to stop moving before each click, which cost about a second per click in
    // a panel and made the longer tests time out when several ran at once.
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    // The built app, as users run it: a fresh browser context loads about 20 files instead of
    // the dev server's 280 or so. E2E_DEV_SERVER=1 uses the dev server.
    // A throwaway in-memory database per run. The AI assistant is enabled with
    // a dummy key because its spec mocks the AI endpoint.
    command: process.env.E2E_DEV_SERVER ? "tsx server/index.ts" : "npm run build && node dist/index.cjs",
    url: `http://127.0.0.1:${PORT}/api/config`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: process.env.E2E_DEV_SERVER ? "development" : "production",
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DATABASE_URL: "",
      SYMLIT_DATA_DIR: ":memory:",
      SYMLIT_SEED_DEMO: "false",
      GEMINI_API_KEY: "e2e-placeholder",
    },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Optional: use a preinstalled Chromium instead of `npx playwright install`.
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
          : {},
      },
    },
  ],
});
