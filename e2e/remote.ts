import {
  test,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Page,
  type Response,
} from "@playwright/test";

// Remote runs (preview / staging): PLAYWRIGHT_BASE_URL points at a deployed app and there is NO DATABASE_URL (CI must
// never touch the staging database). Tests that read or write the database directly skip themselves there with
// NEEDS_DB; they still run in full locally (`pnpm e2e`, throwaway database from scripts/with-db.mjs) and the same
// behaviour is covered by tests/api. T1-01 adds a test-support API so the whole suite can run against staging.
export const REMOTE = !!process.env.PLAYWRIGHT_BASE_URL;

export const NEEDS_DB =
  "needs direct DB access; covered locally and by tests/api — remote harness planned (T1-01)";

/** Staff TOTP must never be enrolled on staging seed accounts (first-come enrolment binds a secret we don't own). */
export const NEEDS_STAFF_FIXTURE =
  "needs a 2FA-enrolled staff account: created in the DB locally, through the test-support API remotely (TEST_SUPPORT_SECRET in the runner environment); staff TOTP is never enrolled on staging seeds — covered locally and by tests/api";

/** Tests that change shared seed state that a later remote run would rely on (not idempotent). */
export const NEEDS_FIXTURE_RESET =
  "mutates shared seed data non-idempotently and needs a fixture reset; covered locally and by tests/api — remote harness planned (T1-01)";

/**
 * The non-production test-support API (TSUP-01..05) is usable when the runner holds TEST_SUPPORT_SECRET (>= 32 chars):
 * remotely against preview/staging, and locally when the same variable is exported for `pnpm e2e` (the local app
 * inherits the runner's environment). Specs built only on TSUP fixtures (no direct DB access) run in both places.
 */
export const TSUP_AVAILABLE = (process.env.TEST_SUPPORT_SECRET ?? "").length >= 32;

/**
 * Staff sessions (e2e/auth/staff-api.ts enrolledStaffSession): locally from the run's database; remotely only through
 * the test-support API (TSUP-03 `staff` fixture + TSUP-05 TOTP, T6-17), never on staging seed staff.
 */
export const STAFF_FIXTURE_AVAILABLE = !REMOTE || TSUP_AVAILABLE;

/** Fixture accounts (staff, buyers) exist locally in the DB and remotely through the test-support API. */
export const FIXTURE_ACCOUNTS_AVAILABLE = STAFF_FIXTURE_AVAILABLE;
export const NEEDS_FIXTURE_ACCOUNT =
  "needs a fresh fixture account: created in the DB locally, through the test-support API remotely (TEST_SUPPORT_SECRET in the runner environment) — covered locally and by tests/api";

export const NEEDS_TSUP =
  "needs the test-support API (TEST_SUPPORT_SECRET in the runner environment, TSUP-03/04); the same rules run locally in the DB-fixture specs (e2e/marketplace/m2-visibility.spec.ts, e2e/security/m2-permission-matrix.spec.ts)";

/**
 * GET through the API request context. On a remote run every request comes from one CI runner IP, so the per-IP
 * limits (`public-read` 120/min, API_REFERENCE "Rate limits") can answer 429 to the suite itself. Remotely a 429 waits
 * for its Retry-After (the test timeout grows by the wait) and retries, at most twice; the caller still asserts the
 * final status. Locally a 429 is returned as is: there it is a real finding. Rate limiting itself is covered by tests/api.
 */
export async function getPacingRateLimit(request: APIRequestContext, url: string): Promise<APIResponse> {
  for (let attempt = 0; ; attempt++) {
    const res = await request.get(url);
    if (!REMOTE || res.status() !== 429 || attempt >= 2) return res;
    const waitSec = Math.min(Math.max(Number(res.headers()["retry-after"]) || 60, 1), 61);
    test.info().setTimeout(test.info().timeout + waitSec * 1000 + 5_000);
    await new Promise((r) => setTimeout(r, waitSec * 1000));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * page.goto for public catalogue pages. Those pages spend the same per-IP `public-read` budget as /api/v1/catalog
 * (security review M2 M-2, page-rate-limit.ts), and a refused page renders its error state with status 500
 * ("Product could not be loaded (RATE-LIMITED)" in the runtime log). Remotely only: after a 5xx, one cheap
 * public-read call (CATL home) tells whether the runner's IP is over budget; only then wait for its Retry-After and
 * load the page again, at most twice. Any other 5xx, and every 5xx locally, is returned to the caller's assertions.
 */
export async function gotoPacingRateLimit(page: Page, url: string): Promise<Response | null> {
  for (let attempt = 0; ; attempt++) {
    const res = await page.goto(url);
    if (!REMOTE || !res || res.status() < 500 || attempt >= 2) return res;
    const probe = await page.request.get("/api/v1/catalog/home");
    if (probe.status() !== 429) return res;
    const waitSec = Math.min(Math.max(Number(probe.headers()["retry-after"]) || 60, 1), 61);
    test.info().setTimeout(test.info().timeout + waitSec * 1000 + 15_000);
    await sleep(waitSec * 1000);
  }
}

/**
 * Harness-only request headers: the Vercel protection bypass and toolbar skip (playwright.config.ts) and the per-test
 * client IP (isolateClient). Playwright's extraHTTPHeaders go on EVERY request a page makes, cross-origin ones too.
 */
const HARNESS_HEADERS = ["x-vercel-protection-bypass", "x-vercel-skip-toolbar", "x-forwarded-for"] as const;
const scoped = new WeakSet<BrowserContext>();

/**
 * Remote runs only: keep the harness headers on requests to the app under test and strip them from every other origin.
 * A browser upload on a preview PUTs straight to the Vercel Blob API (vercel.com/api/blob, storage driver `blob`);
 * with the harness headers attached, its CORS preflight fails ("x-vercel-skip-toolbar is not allowed by
 * Access-Control-Allow-Headers") and the upload never starts (e2e-preview run 47350534726, J3 journey). A real
 * browser never sends these headers, and the bypass secret must not leave the deployment's origin anyway. Idempotent
 * per browser context; a no-op locally (the local storage driver uploads same-origin, nothing is intercepted).
 */
export async function harnessHeadersFirstPartyOnly(target: Page | BrowserContext): Promise<void> {
  if (!REMOTE) return;
  const context = "context" in target ? target.context() : target;
  if (scoped.has(context)) return;
  scoped.add(context);
  const appOrigin = new URL(test.info().project.use.baseURL!).origin;
  await context.route(
    (url) => (url.protocol === "https:" || url.protocol === "http:") && url.origin !== appOrigin,
    async (route) => {
      const headers = await route.request().allHeaders();
      for (const name of HARNESS_HEADERS) delete headers[name];
      await route.fallback({ headers });
    },
  );
}
