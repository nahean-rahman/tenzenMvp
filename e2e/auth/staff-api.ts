// Fast staff set-up for e2e journeys that are not about sign-in itself: creates a staff user and completes the real
// sign-in + TOTP step through the real Better Auth endpoints (AUTH-02, AUTH-09, AUTH-10) inside the page's browser
// context, so the context ends up holding a 2FA-verified staff session. The UI enrolment journey is covered by
// e2e/auth/staff.spec.ts.
//
// Two sources for the staff user (T6-17), one code path for the spec:
// - TEST_SUPPORT_SECRET in the runner environment (remote preview/staging, or a local run that exports it): the staff
//   user comes from the non-production test-support API (TSUP-03 `staff` fixture in a namespace of its own, TSUP-05
//   TOTP enrolment), so specs run against staging without touching its database or its seed staff. Specs that use it
//   call `releaseStaffFixtures` in afterAll (TSUP-04 reset of every namespace this worker created).
// - otherwise (local `pnpm e2e`): the user is created in the run's throwaway database and enrols TOTP through
//   /two-factor/enable, as before.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { REMOTE, TSUP_AVAILABLE, authPost as pacedAuthPost } from "../remote";
export { STAFF_FIXTURE_AVAILABLE } from "../remote";
import { TEST_PASSWORD, createUser, totp } from "./helpers";

const tsupHeaders = () => ({ "x-test-support-secret": process.env.TEST_SUPPORT_SECRET ?? "" });
const fakeIp = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

/** Namespaces created by this worker since the last release (TSUP-04 removes them). */
const created: string[] = [];

/** `ns-<tag>-<8 hex>` within TEST_FIXTURE_NAMESPACE_RE (`^ns-[a-z0-9][a-z0-9-]{1,36}$`). */
function staffNamespace(tag: string): string {
  const t = tag.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "staff";
  return `ns-${t}-${randomUUID().slice(0, 8)}`;
}

/**
 * POST with the remote 429 policy, for test-support calls (`write`, 60 / min per IP; auth calls use the shared
 * pacer, `authPost` below): remotely the edge sets the client IP itself, so every call of a run shares the runner's
 * budget, and a 429 waits for its Retry-After and retries, at most three times (the test timeout grows by the wait).
 * Locally the per-call X-Forwarded-For keeps tests apart and a 429 is returned as is (a real finding there).
 */
async function postPacing(req: APIRequestContext, path: string, headers: Record<string, string>, data: unknown): Promise<APIResponse> {
  for (let attempt = 0; ; attempt++) {
    const res = await req.post(path, { headers, data });
    if (!REMOTE || res.status() !== 429 || attempt >= 3) return res;
    const waitSec = Math.min(Math.max(Number(res.headers()["retry-after"]) || 60, 1), 61);
    test.info().setTimeout(test.info().timeout + waitSec * 1000 + 5_000);
    await new Promise((r) => setTimeout(r, waitSec * 1000));
  }
}
/** Auth calls are paced across workers and retried after a 429 by e2e/remote.ts `authPost` (one budget per path). */
const authPost = (page: Page, path: string, headers: Record<string, string>, data: unknown | (() => unknown)) =>
  pacedAuthPost(page.request, path, () => ({ headers, data: typeof data === "function" ? data() : data }));
/** A test-support call from its own client IP (locally; remotely the edge decides). */
const tsupPost = (req: APIRequestContext, path: string, data: unknown) =>
  postPacing(req, path, { ...tsupHeaders(), "x-forwarded-for": fakeIp() }, data);

/**
 * An address for a record a test creates through the app (an invitation, say) rather than through TSUP-03. With the
 * test-support API it lives in a tracked namespace (`<role>.ns-…@example.test`), so releaseStaffFixtures removes what
 * TSUP-04 matches by address; otherwise the `fallback` address the spec always used.
 */
export function namespacedEmail(role: string, tag: string, fallback: string): string {
  if (!TSUP_AVAILABLE) return fallback;
  const namespace = staffNamespace(tag);
  created.push(namespace);
  return `${role}.${namespace}@example.test`;
}

/** TSUP-03 `staff` fixture in a namespace of its own (tracked for releaseStaffFixtures). */
async function tsupStaffUser(page: Page, role: StaffRole, tag: string) {
  const namespace = staffNamespace(tag);
  created.push(namespace);
  const fx = await tsupPost(page.request, "/api/test-support/fixtures", {
    fixture: "staff",
    namespace,
    password: TEST_PASSWORD,
    staffRoles: [role],
  });
  expect(fx.status(), "TSUP-03 staff fixture").toBe(201);
  return { ...((await fx.json()) as { users: { id: string; email: string }[] }).users[0]!, namespace };
}

/**
 * A staff member with a password and NO TOTP yet (the first sign-in enrols, WF-057): created in the run's database
 * locally, through the TSUP-03 `staff` fixture (without TSUP-05) when the test-support API is available.
 */
export async function newStaffAccount(page: Page, role: StaffRole, tag: string) {
  if (!TSUP_AVAILABLE) {
    const u = await createUser({ tag, staffRoles: [role] });
    return { id: u.id, email: u.email, password: TEST_PASSWORD };
  }
  const u = await tsupStaffUser(page, role, tag);
  return { id: u.id, email: u.email, password: TEST_PASSWORD };
}

/**
 * An active buyer (Owner of a fictional buyer company) with the shared test password: created in the run's database
 * locally, through the TSUP-03 `buyer` fixture in a tracked namespace when the test-support API is available. The
 * fixture names its user `[TEST] Buyer owner <namespace>` (apps/web/src/server/services/test-support.ts); tests that
 * show the name compare against it, so a renamed fixture fails loudly.
 */
export async function newBuyerAccount(tag: string, opts: { name?: string } = {}) {
  if (!TSUP_AVAILABLE) {
    const u = await createUser({ tag, buyerCompany: true, ...(opts.name ? { name: opts.name } : {}) });
    return { id: u.id, email: u.email, password: TEST_PASSWORD, name: opts.name ?? "Test User (fictional)" };
  }
  const namespace = staffNamespace(tag);
  created.push(namespace);
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    ...(use.extraHTTPHeaders ? { extraHTTPHeaders: use.extraHTTPHeaders } : {}),
  });
  try {
    const fx = await tsupPost(ctx, "/api/test-support/fixtures", { fixture: "buyer", namespace, password: TEST_PASSWORD });
    expect(fx.status(), "TSUP-03 buyer fixture").toBe(201);
    const u = ((await fx.json()) as { users: { id: string; email: string }[] }).users[0]!;
    return { id: u.id, email: u.email, password: TEST_PASSWORD, name: `[TEST] Buyer owner ${namespace}` };
  } finally {
    await ctx.dispose();
  }
}

/** TSUP-03 staff fixture + TSUP-05 TOTP, then the real staff sign-in and TOTP verification in the page. */
async function tsupStaffSession(page: Page, roles: StaffRole[], tag: string) {
  // TSUP-03 creates one user per listed role; a multi-role staff member exists only as a database fixture.
  if (roles.length !== 1) throw new Error(`TSUP staff fixtures hold exactly one role (asked for ${roles.join(", ")})`);
  const user = await tsupStaffUser(page, roles[0]!, tag);
  const enrol = await tsupPost(page.request, "/api/test-support/staff-totp", { email: user.email });
  expect(enrol.status(), "TSUP-05 staff TOTP").toBe(200);
  const { secret } = (await enrol.json()) as { secret: string };
  const headers = { origin: new URL(test.info().project.use.baseURL!).origin, "x-forwarded-for": fakeIp() };
  const signIn = await authPost(page, "/api/auth/sign-in/email", headers, {
    email: user.email,
    password: TEST_PASSWORD,
    rememberMe: false,
    portal: "staff",
  });
  expect(signIn.status(), "staff sign-in").toBe(200);
  expect((await signIn.json()).twoFactorRedirect, "TOTP challenge for an enrolled staff member").toBe(true);
  const verify = await authPost(page, "/api/auth/two-factor/verify-totp", headers, () => ({ code: totp(secret) }));
  expect(verify.status(), "two-factor verify").toBe(200);
  return { id: user.id, email: user.email, password: TEST_PASSWORD, namespace: user.namespace as string | null };
}

/**
 * `name` applies to the database fixture only; a TSUP staff member is named `[TEST] Staff <role> <namespace>`, unique
 * per call as well (read it from ME-01 when a test needs it).
 */
export async function enrolledStaffSession(page: Page, roles: StaffRole[], tag = "staff", opts: { name?: string } = {}) {
  if (TSUP_AVAILABLE) return tsupStaffSession(page, roles, tag);
  const u = await createUser({ tag, staffRoles: roles, ...(opts.name ? { name: opts.name } : {}) });
  // Auth endpoints are rate limited per client IP: every staff member gets its own.
  // Better Auth checks the Origin of cookie-bearing POSTs (CSRF), as a browser would send it.
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const headers = { origin, "x-forwarded-for": fakeIp() };
  const signIn = await page.request.post("/api/auth/sign-in/email", {
    headers,
    data: { email: u.email, password: TEST_PASSWORD, rememberMe: false, portal: "staff" },
  });
  expect(signIn.status(), "staff sign-in").toBe(200);
  expect((await signIn.json()).twoFactorEnrollmentRequired).toBe(true);
  const enable = await page.request.post("/api/auth/two-factor/enable", { headers, data: { password: TEST_PASSWORD } });
  expect(enable.status(), "two-factor enable").toBe(200);
  const { totpURI } = (await enable.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret")!;
  const verify = await page.request.post("/api/auth/two-factor/verify-totp", { headers, data: { code: totp(secret) } });
  expect(verify.status(), "two-factor verify").toBe(200);
  return { ...u, namespace: null as string | null };
}

/**
 * afterAll of every spec that signs staff in through `enrolledStaffSession`: TSUP-04 removes the namespaces this
 * worker created (users, sessions, notifications; audit rows stay). A no-op without the test-support API (the local
 * database is thrown away after the run). Best effort, like the journey harness: a failed reset leaves only
 * `[TEST]` records in a reserved `ns-…` namespace and must not fail the spec.
 */
export async function releaseStaffFixtures(): Promise<void> {
  if (!TSUP_AVAILABLE || created.length === 0) return;
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    ...(use.extraHTTPHeaders ? { extraHTTPHeaders: use.extraHTTPHeaders } : {}),
  });
  try {
    // Newest first: records a test made later (a buyer's ticket, say) can point at an earlier namespace's user (the
    // staff member who created or worked it), and TSUP-04 refuses to delete a user that is still referenced. One more
    // pass catches anything that still pointed elsewhere on the first try.
    let pending = created.splice(0).reverse();
    for (let pass = 0; pass < 2 && pending.length > 0; pass++) {
      const failed: string[] = [];
      for (const namespace of pending) {
        const res = await tsupPost(ctx, "/api/test-support/fixtures/reset", { namespace }).catch(() => null);
        if (res?.status() !== 200) failed.push(namespace);
      }
      pending = failed;
    }
  } finally {
    await ctx.dispose();
  }
}
