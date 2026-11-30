// Review M0 security M-5: every response carries the security headers (pages, console pages, API routes, the 404
// page), and the consoles cannot be framed. HSTS is asserted only against an https deployment (staging/preview);
// the local run is plain http with APP_ENV=test, where HSTS must be absent.
import { expect, test, type APIResponse } from "@playwright/test";

function expectSecurityHeaders(res: APIResponse, what: string) {
  const h = res.headers();
  const csp = h["content-security-policy"] ?? "";
  for (const d of ["frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'", "form-action 'self'"]) {
    expect(csp, `${what}: ${d}`).toContain(d);
  }
  expect(h["x-frame-options"], what).toBe("DENY");
  expect(h["referrer-policy"], what).toBe("strict-origin-when-cross-origin");
  expect(h["x-content-type-options"], what).toBe("nosniff");
  expect(h["permissions-policy"], what).toBe("camera=(), microphone=(), geolocation=()");
}

test.describe("@WF-115 @WF-122 @WF-131 security headers on every response", () => {
  test("@WF-115 @WF-122 @WF-131 pages, consoles, API routes and the 404 page send CSP, XFO, Referrer-Policy, nosniff, Permissions-Policy", async ({
    request,
    baseURL,
  }) => {
    for (const path of ["/", "/auth/sign-in", "/admin/sign-in", "/support/sign-in", "/buyer", "/api/health", "/api/v1/me", "/no-such-page-qa"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expectSecurityHeaders(res, path);
      const hsts = res.headers()["strict-transport-security"];
      if (baseURL?.startsWith("https://")) expect(hsts, path).toBe("max-age=63072000; includeSubDomains");
      else expect(hsts, path).toBeUndefined();
    }
  });

  test("@WF-115 @WF-131 a console sign-in page cannot be framed by another origin", async ({ page, baseURL }) => {
    await page.setContent(`<iframe id="f" src="${baseURL}/admin/sign-in"></iframe>`);
    const frame = page.frame({ url: /\/admin\/sign-in/ });
    // Chromium blocks the navigation (frame-ancestors / XFO): the frame never shows the sign-in form.
    await page.waitForTimeout(1500);
    const blocked = !frame || (await frame.locator("form").count().catch(() => 0)) === 0;
    expect(blocked).toBe(true);
  });
});
