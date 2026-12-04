import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a production build, with the demo assistant (no AWS needed). Every test gets a new browser
 * context, so new cookies and a fresh sandbox: tests never depend on each other. Each runs on a desktop size and on a
 * 360 px wide phone with touch (web-ui R7.1).
 */
const PORT = 3123;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } },
    { name: "phone", use: { ...devices["Desktop Chrome"], viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
  ],
  webServer: {
    command: `next build && next start --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env["CI"],
    timeout: 180_000,
    env: {
      COOKIE_SECURE: "false",
      AI_PROVIDER: "demo",
      DEMO_MODEL_DELAY_MS: "250",
      // E2E_TABLE_NAME runs the app on DynamoDB (with DYNAMODB_ENDPOINT for DynamoDB Local); otherwise in memory.
      ...(process.env["E2E_TABLE_NAME"] ? { TABLE_NAME: process.env["E2E_TABLE_NAME"] } : {}),
    },
  },
});
