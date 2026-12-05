import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  test,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
  type Locator,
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

/** The error reference a public catalogue page renders when its client is over the `public-read` budget. */
const RATE_LIMITED_REF = "RATE-LIMITED";

/** Remotely: when the runner's IP is over the `public-read` budget (a CATL home probe answers 429), wait it out. */
async function waitPublicReadWindow(page: Page): Promise<void> {
  const probe = await page.request.get("/api/v1/catalog/home");
  if (probe.status() !== 429) return;
  const waitSec = Math.min(Math.max(Number(probe.headers()["retry-after"]) || 60, 1), 61);
  test.info().setTimeout(test.info().timeout + waitSec * 1000 + 15_000);
  await sleep(waitSec * 1000);
}

/**
 * Pages whose over-budget answer is NOT a 5xx: the category landing (WF-002) catches `PageRateLimitedError` and renders
 * its own error state with reference RATE-LIMITED and status 200 (e2e/marketplace/page-read-budget.spec.ts). Remotely
 * every request of the run shares the runner's IP (the edge sets X-Forwarded-For, so isolateClient does not isolate),
 * and a burst of category tests at one width can spend the 120/min budget: `/c/<unknown>` then answers 200 with the
 * error state instead of 404, and `/c/<slug>?pageSize=1` shows no pagination (staging gate run 47466373246).
 * These helpers retry only when the answer carries the RATE-LIMITED reference, after the window, at most twice;
 * locally (loopback clients are not counted) they are a plain request / navigation. The caller asserts the final answer.
 */
export async function getPageRead(
  page: Page,
  url: string,
  options?: Parameters<APIRequestContext["get"]>[1],
): Promise<APIResponse> {
  for (let attempt = 0; ; attempt++) {
    const res = await page.request.get(url, options);
    if (!REMOTE || attempt >= 2 || !(await res.text()).includes(RATE_LIMITED_REF)) return res;
    await waitPublicReadWindow(page);
  }
}

/** The current page (after a goto, click or reload) once it is not the RATE-LIMITED error state; see getPageRead. */
export async function settlePageRead(page: Page): Promise<void> {
  for (let attempt = 0; REMOTE && attempt < 2; attempt++) {
    await page.waitForLoadState("load");
    if ((await page.getByText(RATE_LIMITED_REF).count()) === 0) return;
    await waitPublicReadWindow(page);
    await page.reload();
  }
}

/** page.goto for the pages getPageRead describes; returns the response of the last navigation. */
export async function gotoPageRead(page: Page, url: string): Promise<Response | null> {
  let res = await page.goto(url);
  for (let attempt = 0; REMOTE && attempt < 2; attempt++) {
    if ((await page.getByText(RATE_LIMITED_REF).count()) === 0) break;
    await waitPublicReadWindow(page);
    res = await page.goto(url);
  }
  return res;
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

// ---- Auth rate limit pacing (remote runs) -------------------------------------------------------------------------
//
// Better Auth limits every /api/auth/* path per client IP and path (AUTH_RATE in apps/web/src/server/auth.ts:
// sign-in, sign-up, e-mail OTP, password reset, two-factor: 10 per 60 s). Its window counts from the LAST allowed
// request: allowed requests keep the count growing, and the count resets only after 60 s without one (the 11th call
// waits for that). On a deployed app the edge sets X-Forwarded-For itself, so every request of a remote run shares the
// runner's IP and both workers spend the same 10-call budget (run 47440649595: 63 failures, most of them a 429 on a
// sign-in whose helper did not wait, or a UI sign-in that stayed on the sign-in page with "Too many attempts").
//
// Remotely every auth call of the suite therefore goes through `authPost` (API) or `submitAuthForm` (UI), which
// 1. take a slot from a pacer shared by all workers of the machine (a JSON state file under a mkdir lock in the OS temp
//    dir, keyed by the base URL so back-to-back Playwright invocations against one deployment share it too). It
//    mirrors the server's window: at most AUTH_BUDGET calls per path, then a pause of AUTH_QUIET_MS after the last;
// 2. on a 429 anyway (another client on the IP, clock skew), wait for Retry-After + 1 s and send again, at most
//    AUTH_RETRIES times. The caller still asserts the final answer, so a wrong-password or rate-limit test keeps its
//    own assertion; every wait raises the test timeout by the same amount.
// Locally (no PLAYWRIGHT_BASE_URL) both are a plain post / click: tests use their own X-Forwarded-For there and a 429
// is a real finding. Rate limiting itself is covered by tests/api.

/** Calls per path and window the pacer allows (the server allows 10; one is left for slack). */
const AUTH_BUDGET = 9;
/** Pause after the last call of a full window: the server's 60 s plus margin for request latency. */
const AUTH_QUIET_MS = 63_000;
const AUTH_RETRIES = 4;

interface PaceState {
  count: number;
  /** Time of the latest granted call (may lie in the future: a slot reserved after a pause). */
  last: number;
  /** No call before this time (after a 429). */
  notBefore: number;
}

function paceDir(): string {
  const base = process.env.PLAYWRIGHT_BASE_URL ?? "local";
  return path.join(os.tmpdir(), `tenzen-e2e-auth-pace-${createHash("sha1").update(base).digest("hex").slice(0, 12)}`);
}

async function withPaceLock<T>(fn: (file: string) => Promise<T>): Promise<T> {
  const dir = paceDir();
  await mkdir(dir, { recursive: true });
  const lock = path.join(dir, "lock");
  for (let i = 0; ; i++) {
    try {
      await mkdir(lock);
      break;
    } catch {
      // The lock is held only for a file read and write; an old one was left by a killed worker.
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 10_000) await rm(lock, { recursive: true, force: true });
      if (i > 2_000) throw new Error("auth pacer lock timed out");
      await sleep(25);
    }
  }
  try {
    return await fn(path.join(dir, "state.json"));
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

async function updatePace(key: string, change: (s: PaceState, now: number) => number): Promise<number> {
  return withPaceLock(async (file) => {
    const all = (await readFile(file, "utf8").then(JSON.parse, () => ({}))) as Record<string, PaceState>;
    const s = all[key] ?? { count: 0, last: 0, notBefore: 0 };
    const at = change(s, Date.now());
    all[key] = s;
    await writeFile(file, JSON.stringify(all));
    return at;
  });
}

/** `/api/auth/sign-in/email?x` → `/sign-in/email` (Better Auth's rate-limit path). */
function authPath(url: string): string {
  const p = new URL(url, "http://x").pathname;
  return p.startsWith("/api/auth/") ? p.slice("/api/auth".length) : p;
}

async function waitWithTimeout(ms: number): Promise<void> {
  if (ms <= 0) return;
  test.info().setTimeout(test.info().timeout + ms + 10_000);
  await sleep(ms);
}

/** Remote only: waits for this worker's turn to send one call to the auth `path` (see above). */
export async function authSlot(pathName: string): Promise<void> {
  if (!REMOTE) return;
  const at = await updatePace(pathName, (s, now) => {
    let grant = Math.max(now, s.last, s.notBefore);
    if (grant - s.last >= AUTH_QUIET_MS) s.count = 0;
    if (s.count >= AUTH_BUDGET) {
      grant = Math.max(grant, s.last + AUTH_QUIET_MS);
      s.count = 0;
    }
    s.count += 1;
    s.last = grant;
    return grant;
  });
  await waitWithTimeout(at - Date.now());
}

/** Remote only: a 429 on `path` arrived; nobody calls it again before Retry-After + 1 s. Waits for that time. */
async function authBackOff(pathName: string, retryAfter: string | undefined): Promise<void> {
  const waitSec = Math.min(Math.max(Number(retryAfter) || 60, 1), 61) + 1;
  const until = await updatePace(pathName, (s, now) => {
    s.notBefore = Math.max(s.notBefore, now + waitSec * 1000);
    s.count = 0;
    s.last = 0;
    return s.notBefore;
  });
  await waitWithTimeout(until - Date.now());
}

type PostOptions = Parameters<APIRequestContext["post"]>[1];

/**
 * POST to a Better Auth endpoint (`/api/auth/...`). Remotely: paced across workers and retried after a 429 (above);
 * locally a plain `req.post`. The caller asserts the status, as before. Pass the options as a function when the body
 * goes stale while waiting (a TOTP code is valid for 30 s): it is called right before each send.
 */
export async function authPost(
  req: APIRequestContext,
  url: string,
  options?: PostOptions | (() => PostOptions),
): Promise<APIResponse> {
  const opts = () => (typeof options === "function" ? options() : options);
  if (!REMOTE) return req.post(url, opts());
  const key = authPath(url);
  for (let attempt = 0; ; attempt++) {
    await authSlot(key);
    const res = await req.post(url, opts());
    if (res.status() !== 429 || attempt >= AUTH_RETRIES) return res;
    await authBackOff(key, res.headers()["retry-after"]);
  }
}

/**
 * Clicks the submit button of an auth form (sign-in "Sign In" / "Continue", two-factor "Verify & …") whose submission
 * POSTs to `/api/auth${apiPath}`. Remotely: takes a pacer slot first and, when the answer is a 429 (the form shows
 * "Too many attempts in a short time…"), waits for Retry-After + 1 s and submits the same form again, at most
 * AUTH_RETRIES times; the caller then asserts what the form shows, exactly as before. Locally a plain click.
 * `fill` (optional) fills what goes stale while waiting (a TOTP code) and runs right before each submission.
 */
export async function submitAuthForm(
  page: Page,
  submit: Locator,
  apiPath = "/sign-in/email",
  fill?: () => Promise<void>,
): Promise<void> {
  if (!REMOTE) {
    await fill?.();
    await submit.click();
    return;
  }
  for (let attempt = 0; ; attempt++) {
    await authSlot(apiPath);
    await fill?.();
    const answered = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === `/api/auth${apiPath}`,
    );
    await submit.click();
    const res = await answered;
    if (res.status() !== 429 || attempt >= AUTH_RETRIES) return;
    await authBackOff(apiPath, res.headers()["retry-after"]);
  }
}
