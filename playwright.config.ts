import { randomUUID } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

// One id per `playwright test` invocation, inherited by the workers (they re-load this file with it already set):
// keys the shared seed-session cache in e2e/shell/helpers.ts so a run never reuses another run's sessions.
process.env.E2E_RUN_ID ??= randomUUID();

const baseURL = process.env.PLAYWRIGHT_BASE_URL || undefined;
// Local app port: E2E_PORT lets parallel lanes (each in its own worktree and DB) run side by side; 3100 by default.
const port = Number(process.env.E2E_PORT || 3100);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("E2E_PORT must be a port number 1024-65535");
const localURL = `http://localhost:${port}`;
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

const widths = [375, 390, 768, 1280, 1440] as const;

/**
 * Mobile audit (18 Dec 2026): phone emulation in WebKit (the iOS Safari engine) and Chromium (Android Chrome) at 375
 * and 430 px, with touch and the mobile user agent. Engine emulation, not physical devices. Opt-in with E2E_MOBILE=1
 * because CI installs Chromium only (`playwright install chromium`); run with
 * `E2E_MOBILE=1 pnpm e2e e2e/mobile` (or `pnpm exec playwright install webkit` first on a fresh machine).
 */
const MOBILE_SPECS = /e2e[\\/]mobile[\\/]/;
const phones = [
  ["webkit", "iPhone 13"],
  ["chromium", "Pixel 7"],
] as const;
const mobileProjects = phones.flatMap(([engine, device]) =>
  ([375, 430] as const).map((width) => ({
    name: `mobile-${engine}-${width}`,
    testMatch: MOBILE_SPECS,
    use: { ...devices[device], viewport: { width, height: width === 375 ? 667 : 932 } },
  })),
);

export default defineConfig({
  testDir: "e2e",
  grep: process.env.E2E_GREP ? new RegExp(process.env.E2E_GREP) : undefined,
  fullyParallel: true,
  // Remote (preview/staging): every request comes from one runner IP and the auth rate limit is 10/min per IP, so
  // keep concurrency low there. Local runs keep Playwright's default.
  workers: baseURL ? 2 : undefined,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // The JSON report feeds scripts/wf-coverage.mjs (per-WF ran / passed / skipped, CTO D1, T6-19). It comes last so it
  // is written after the HTML reporter has (re)created playwright-report/.
  // No HTML report on remote runs: it embeds the error text (which can hold request headers, S6-1) as compressed
  // data that the pre-upload secret scan cannot read. Remote CI uploads only the redacted, scanned results.json.
  reporter:
    process.env.CI && !baseURL
      ? [
          ["list"],
          ["html", { open: "never" }],
          ["json", { outputFile: "playwright-report/results.json" }],
        ]
      : [["list"], ["json", { outputFile: "playwright-report/results.json" }]],
  use: {
    baseURL: baseURL ?? localURL,
    // No traces on remote runs: a trace records request headers and bodies (the bypass and test-support secrets,
    // session cookies, sign-in bodies) and CI uploads the report as an artifact (security review M6 S6-1).
    trace: baseURL ? "off" : "retain-on-failure",
    // On Vercel previews, also skip the injected Vercel Toolbar: its feedback iframe keeps a connection open, so
    // `networkidle` never settles (preview e2e on PR #8: WF-122 styleguide CSP test timed out at every width).
    extraHTTPHeaders: bypass
      ? { "x-vercel-protection-bypass": bypass, "x-vercel-skip-toolbar": "1" }
      : {},
  },
  projects: [
    ...widths.map((width) => ({
      name: `chromium-${width}`,
      // The phone-emulation specs in e2e/mobile/ run only in the mobile projects below.
      testIgnore: MOBILE_SPECS,
      use: { ...devices["Desktop Chrome"], viewport: { width, height: width < 500 ? 800 : 900 } },
    })),
    ...(process.env.E2E_MOBILE ? mobileProjects : []),
  ],
  // Local app only: build + start it with APP_ENV=test (DATABASE_URL comes from scripts/with-db.mjs).
  webServer: baseURL
    ? undefined
    : {
        // `next start` directly so the port follows E2E_PORT (the package `start` script pins 3100).
        command: `pnpm --filter @tenzen/web build && pnpm --filter @tenzen/web exec next start --port ${port}`,
        url: `${localURL}/api/health`,
        timeout: 240_000,
        reuseExistingServer: false,
        // Absolute public file URLs are built from APP_BASE_URL; point it at this server, not the 3000 default.
        env: {
          APP_ENV: process.env.APP_ENV ?? "test",
          ROBOTS_NOINDEX: "true",
          APP_BASE_URL: localURL,
        },
      },
});
