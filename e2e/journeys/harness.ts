// Cross-role journey harness (T1-33). One code path for local and remote runs:
// - local (`pnpm e2e`, throwaway database): staff, buyers and email codes come from the run's database (../auth helpers);
// - remote (PLAYWRIGHT_BASE_URL) with TEST_SUPPORT_SECRET in the runner's environment: the same records come from the
//   non-production test-support API (TSUP-01..05, T1-01), namespaced so TSUP-04 removes them afterwards;
// - remote without the secret: the journey skips itself (JOURNEY_NEEDS_HARNESS).
// The secret is read from the environment only and is never logged.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, isolateClient, latestOtp, totp } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { REMOTE, harnessHeadersFirstPartyOnly, authPost } from "../remote";

const SECRET = process.env.TEST_SUPPORT_SECRET ?? "";
/** Remote runs use the test-support API; it answers 404 unless the secret matches (never in production). */
export const VIA_TSUP = REMOTE && SECRET.length >= 32;
export const JOURNEY_RUNNABLE = !REMOTE || VIA_TSUP;
export const JOURNEY_NEEDS_HARNESS =
  "remote journey needs TEST_SUPPORT_SECRET in the runner environment (test-support API, T1-01); runs in full locally";

const tsupHeaders = () => ({ "x-test-support-secret": SECRET });

/**
 * A namespace for this test's records: `<role>.<ns>@example.test` (TSUP-04 deletes by that suffix). Namespaces are
 * reserved as `ns-…` (security M-4) so fixture addresses never overlap seed accounts.
 */
export const newNamespace = (prefix: string) => `ns-${prefix}-${randomUUID().slice(0, 8)}`;
export const nsEmail = (role: string, ns: string) => `${role}.${ns}@example.test`;

/** Same-origin header for writes from a page's session. */
export const originOf = () => ({ origin: new URL(test.info().project.use.baseURL!).origin });

/** A fresh page in its own context (own cookies, own client IP), same viewport and headers as the project. */
export async function rolePage(browser: Browser): Promise<Page> {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    ...(use.extraHTTPHeaders ? { extraHTTPHeaders: use.extraHTTPHeaders } : {}),
  });
  // Remote: journey roles upload documents (Blob API, cross-origin); harness headers stay first-party (remote.ts).
  await harnessHeadersFirstPartyOnly(ctx);
  const page = await ctx.newPage();
  await isolateClient(page);
  return page;
}

/** The latest email-verification code for an address (outbox). */
export async function emailCode(page: Page, email: string): Promise<string> {
  if (!VIA_TSUP) return latestOtp(email);
  let otp = "";
  await expect
    .poll(
      async () => {
        const r = await page.request.get(
          `/api/test-support/otp/latest?email=${encodeURIComponent(email)}`,
          {
            headers: tsupHeaders(),
          },
        );
        if (r.status() !== 200) return "";
        otp = ((await r.json()) as { otp: string }).otp;
        return otp;
      },
      { timeout: 15_000 },
    )
    .toMatch(/^\d{6}$/);
  return otp;
}

/** Signs a 2FA-verified staff member into `page` (remote: one TSUP namespace per call); returns the account. */
export async function staffInto(page: Page, role: StaffRole, ns: string) {
  if (!VIA_TSUP) {
    const u = await enrolledStaffSession(page, [role], `j-${role}`);
    return { email: u.email, id: u.id };
  }
  const fx = await page.request.post("/api/test-support/fixtures", {
    headers: tsupHeaders(),
    data: { fixture: "staff", namespace: ns, password: TEST_PASSWORD, staffRoles: [role] },
  });
  expect(fx.status(), "TSUP-03 staff fixture").toBe(201);
  const user = ((await fx.json()) as { users: { id: string; email: string }[] }).users[0]!;
  const enrol = await page.request.post("/api/test-support/staff-totp", {
    headers: tsupHeaders(),
    data: { email: user.email },
  });
  expect(enrol.status(), "TSUP-05 staff TOTP").toBe(200);
  const { secret } = (await enrol.json()) as { secret: string };
  const headers = {
    ...originOf(),
    "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`,
  };
  const signIn = await authPost(page.request, "/api/auth/sign-in/email", {
    headers,
    data: { email: user.email, password: TEST_PASSWORD, rememberMe: false, portal: "staff" },
  });
  expect(signIn.status(), "staff sign-in").toBe(200);
  const verify = await authPost(page.request, "/api/auth/two-factor/verify-totp", () => ({
    headers,
    data: { code: totp(secret) },
  }));
  expect(verify.status(), "two-factor verify").toBe(200);
  return user;
}

/** An active buyer account with a company (a target for the suspend step). */
export async function buyerAccount(page: Page, ns: string): Promise<{ id: string; email: string }> {
  if (!VIA_TSUP) {
    const u = await createUser({
      tag: `j-buyer`,
      name: `Journey Buyer ${ns} (fictional)`,
      buyerCompany: true,
    });
    return { id: u.id, email: u.email };
  }
  const fx = await page.request.post("/api/test-support/fixtures", {
    headers: tsupHeaders(),
    data: { fixture: "buyer", namespace: ns, password: TEST_PASSWORD },
  });
  expect(fx.status(), "TSUP-03 buyer fixture").toBe(201);
  return ((await fx.json()) as { users: { id: string; email: string }[] }).users[0]!;
}

/** Removes the namespaces' records (remote only; the local database is thrown away after the run). */
export async function cleanUp(page: Page, namespaces: string[]) {
  if (!VIA_TSUP) return;
  for (const namespace of namespaces) {
    await page.request.post("/api/test-support/fixtures/reset", {
      headers: tsupHeaders(),
      data: { namespace },
    });
  }
}
