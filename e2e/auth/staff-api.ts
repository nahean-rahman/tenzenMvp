// Fast staff set-up for e2e journeys that are not about sign-in itself: creates a staff user and completes the real
// sign-in + first-time TOTP enrolment through the real Better Auth endpoints (AUTH-02, AUTH-09, AUTH-10) inside the
// page's browser context, so the context ends up holding a 2FA-verified staff session. The UI enrolment journey is
// covered by e2e/auth/staff.spec.ts.
import { randomInt } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, totp } from "./helpers";

export async function enrolledStaffSession(page: Page, roles: StaffRole[], tag = "staff") {
  const u = await createUser({ tag, staffRoles: roles });
  // Auth endpoints are rate limited per client IP: every staff member gets its own.
  // Better Auth checks the Origin of cookie-bearing POSTs (CSRF), as a browser would send it.
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const headers = {
    origin,
    "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`,
  };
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
  return u;
}
