// Security R2-02 (T1-20): every page carries a per-request nonce-based script-src ('strict-dynamic', no
// 'unsafe-inline'), every script Next.js renders carries that nonce, pages still hydrate with zero CSP violations,
// and injected markup (as rich text or a company "about" could carry) cannot run inline script or event handlers.
import { randomInt } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const PAGES = [
  "/",
  "/auth/sign-in",
  "/auth/sign-up",
  "/admin/sign-in",
  "/support/sign-in",
  "/__styleguide",
  "/help",
  "/no-such-page-csp",
];

const scriptSrc = (csp: string) => /(?:^|;\s*)script-src ([^;]+)/.exec(csp)?.[1] ?? "";

async function collectViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to (execute|load)/i.test(m.text()))
      violations.push(m.text());
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations ??= [];
      (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  return violations;
}

test.describe("@WF-131 @WF-122 nonce-based CSP script-src", () => {
  test("@WF-131 @WF-122 pages send a fresh nonce policy and every rendered script carries it", async ({
    request,
  }) => {
    const seen = new Set<string>();
    for (const path of PAGES) {
      const res = await request.get(path, { maxRedirects: 0 });
      const csp = res.headers()["content-security-policy"] ?? "";
      const src = scriptSrc(csp);
      expect(src, path).toMatch(/^'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'$/);
      expect(csp, path).not.toContain("unsafe-inline");
      expect(csp, path).toContain("script-src-attr 'none'");
      const nonce = /'nonce-([^']+)'/.exec(src)![1]!;
      expect(seen.has(nonce), `${path}: nonce reused`).toBe(false);
      seen.add(nonce);
      if (res.status() >= 300 && res.status() < 400) continue;
      const html = await res.text();
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const tag of scripts) expect(tag, `${path}: ${tag}`).toContain(`nonce="${nonce}"`);
    }
  });

  // QA M2 B1: the catalog pages render JSON-LD (`<script type="application/ld+json">`, ADR-007 §6) besides Next's own
  // scripts. A seeded category (top level and leaf), product (PRD-5203) and its supplier profile must carry the nonce
  // on every script, the JSON-LD blocks included. Each page load uses its own client IP (public-read rate class).
  test("@WF-131 @WF-002 @WF-006 @WF-009 catalog pages with JSON-LD carry the request nonce on every script, JSON-LD included", async ({
    request,
  }) => {
    const ownIp = () => ({
      "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`,
    });
    const api = await request.get("/api/v1/catalog/products/PRD-5203", { headers: ownIp() });
    expect(api.status(), "CATL-03 PRD-5203").toBe(200);
    const p = (
      (await api.json()) as {
        product: { id: string; slug: string; supplier: { id: string; slug: string } };
      }
    ).product;
    const cases = [
      { path: "/c/jute-products", ld: ["jsonld-breadcrumbs"] },
      { path: "/c/jute-products/jute-bags", ld: ["jsonld-breadcrumbs"] },
      { path: `/p/${p.slug}-${p.id}`, ld: ["jsonld-product", "jsonld-breadcrumbs"] },
      {
        path: `/s/${p.supplier.slug}-${p.supplier.id}`,
        ld: ["jsonld-organization", "jsonld-breadcrumbs"],
      },
    ];
    const seen = new Set<string>();
    for (const { path, ld } of cases) {
      const res = await request.get(path, { maxRedirects: 0, headers: ownIp() });
      expect(res.status(), path).toBe(200);
      const src = scriptSrc(res.headers()["content-security-policy"] ?? "");
      expect(src, path).toMatch(/^'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'$/);
      const nonce = /'nonce-([^']+)'/.exec(src)![1]!;
      expect(seen.has(nonce), `${path}: nonce reused`).toBe(false);
      seen.add(nonce);
      const html = await res.text();
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const tag of scripts) expect(tag, `${path}: ${tag}`).toContain(`nonce="${nonce}"`);
      for (const id of ld) {
        const block = scripts.filter((t) => t.includes(`data-testid="${id}"`));
        expect(block, `${path}: one ${id} block`).toHaveLength(1);
        expect(block[0], `${path}: ${id}`).toContain('type="application/ld+json"');
        expect(block[0], `${path}: ${id}`).toContain(`nonce="${nonce}"`);
      }
    }
  });

  test("@WF-131 the sign-in page hydrates under the policy with no violations", async ({
    page,
  }) => {
    const violations = await collectViolations(page);
    await page.goto("/auth/sign-in");
    await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
    // Client-side behaviour works (React is running): blur validation shows an error.
    const card = page.getByTestId("sign-in-card");
    await card.getByLabel("Work email").fill("emma@");
    await card.getByLabel("Work email").blur();
    await expect(card.getByText("Enter an email address like name@company.com.")).toBeVisible();
    const fromPage = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    );
    expect([...violations, ...fromPage]).toEqual([]);
  });

  test("@WF-122 the styleguide hydrates under the policy with no violations", async ({ page }) => {
    const violations = await collectViolations(page);
    await page.goto("/__styleguide");
    await page.waitForLoadState("networkidle");
    const fromPage = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    );
    expect([...violations, ...fromPage]).toEqual([]);
  });

  test("@WF-131 injected markup cannot run inline event handlers or inline scripts", async ({
    page,
  }) => {
    await page.goto("/auth/sign-in");
    await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
    await page.evaluate(() => {
      const box = document.createElement("div");
      // What an unsanitised rich-text field would inject.
      box.innerHTML = `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onload="window.__pwned_attr = true"><a id="x" href="#" onclick="window.__pwned_click = true">x</a>`;
      document.body.appendChild(box);
      const s = document.createElement("div");
      s.innerHTML = '<iframe srcdoc="<script>parent.__pwned_frame = true</script>"></iframe>';
      document.body.appendChild(s);
    });
    await page.locator("#x").click();
    await page.waitForTimeout(500);
    const flags = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return [w.__pwned_attr, w.__pwned_click, w.__pwned_frame];
    });
    expect(flags).toEqual([undefined, undefined, undefined]);
  });
});
