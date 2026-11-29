import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.PLAYWRIGHT_BASE_URL || undefined;
const localURL = "http://localhost:3100";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

const widths = [375, 390, 768, 1280, 1440] as const;

export default defineConfig({
  testDir: "e2e",
  grep: process.env.E2E_GREP ? new RegExp(process.env.E2E_GREP) : undefined,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: baseURL ?? localURL,
    trace: "retain-on-failure",
    extraHTTPHeaders: bypass ? { "x-vercel-protection-bypass": bypass } : {},
  },
  projects: widths.map((width) => ({
    name: `chromium-${width}`,
    use: { ...devices["Desktop Chrome"], viewport: { width, height: width < 500 ? 800 : 900 } },
  })),
  // Local app only: build + start it with APP_ENV=test (DATABASE_URL comes from scripts/with-db.mjs).
  webServer: baseURL
    ? undefined
    : {
        command: "pnpm --filter @tenzen/web build && pnpm --filter @tenzen/web start",
        url: `${localURL}/api/health`,
        timeout: 240_000,
        reuseExistingServer: false,
        env: { APP_ENV: process.env.APP_ENV ?? "test", ROBOTS_NOINDEX: "true" },
      },
});
