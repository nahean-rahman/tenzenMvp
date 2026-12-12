// T2-28 QA, remote-capable: BR-DISC-05 / BR-SUP-01/02 / BR-VER-15 / BR-PRD-03 and the buyer-role boundaries on the
// running app using only TSUP-03 fixtures (no direct DB access), so the same checks run against preview / staging:
//   supplier_catalog (3 approved products, the last with a pending revision), supplier_suspended,
//   supplier_unverified_active and buyer_team (owner / manager / viewer), all in one namespace that TSUP-04 removes.
// The namespace's search term matches exactly the fixture products, so every list can be checked for "exactly these".
// Runs wherever TEST_SUPPORT_SECRET is available (remote, or locally when exported); server-side, so one width.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TEST_PASSWORD, isolateClient } from "../auth/helpers";
import { NEEDS_TSUP, TSUP_AVAILABLE, authPost } from "../remote";
import { flagOn } from "../flags";

const ONCE = "chromium-1280";
const tsup = () => ({ "x-test-support-secret": process.env.TEST_SUPPORT_SECRET ?? "" });
const origin = () => ({ origin: new URL(test.info().project.use.baseURL!).origin });

interface Fixture {
  users: { id: string; email: string; role: string }[];
  companies: { id: string; kind: string; name: string; slug: string | null; profilePath: string | null }[];
  products: { id: string; supplierId: string; name: string; path: string; imageUploadIds: string[]; pendingRevisionName: string | null }[];
  searchTerm: string | null;
}

async function fixture(page: Page, fixture: string, namespace: string, extra: Record<string, unknown> = {}) {
  const r = await page.request.post("/api/test-support/fixtures", {
    headers: tsup(),
    data: { fixture, namespace, password: TEST_PASSWORD, ...extra },
  });
  expect(r.status(), `TSUP-03 ${fixture}: ${await r.text()}`).toBe(201);
  return (await r.json()) as Fixture;
}

/**
 * The visibility test makes more public reads than one client IP's public-read budget allows per minute (120, SSR
 * pages included; CTO verify M2 at a2ff242 hit RATE-LIMITED in the DB twin of this spec). Each public API read gets
 * its own client IP and each page load re-isolates the context first (honoured locally; a deployed edge keys its own).
 */
const ownIp = () => ({
  "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`,
});
async function visit(page: Page, url: string) {
  await isolateClient(page);
  return page.goto(url);
}

async function signInAs(page: Page, email: string) {
  await page.context().clearCookies();
  await isolateClient(page);
  const r = await authPost(page.request, "/api/auth/sign-in/email", { headers: origin(), data: { email, password: TEST_PASSWORD } });
  expect(r.status(), `sign-in ${email}`).toBe(200);
}

test.describe("@WF-003 @WF-006 @WF-008 @WF-009 @WF-012 @WF-113 visibility and buyer roles via test-support fixtures", () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(!TSUP_AVAILABLE, NEEDS_TSUP);
    test.skip(info.project.name !== ONCE, "server-side rules, one width is enough");
    await isolateClient(page);
  });

  test("@WF-003 @WF-006 @WF-008 @WF-009 @WF-012 @WF-113 suspended and unverified fixtures never surface; a pending revision stays private; buyer roles hold their keys", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const ns = `ns-qa-${randomUUID().slice(0, 8)}`;
    try {
      const cat = await fixture(page, "supplier_catalog", ns, { productCount: 3 });
      const susp = await fixture(page, "supplier_suspended", ns);
      const unv = await fixture(page, "supplier_unverified_active", ns);
      const team = await fixture(page, "buyer_team", ns);
      const term = cat.searchTerm!;
      const ok = cat.products;
      const bad = [...susp.products, ...unv.products];
      const sOk = cat.companies[0]!;
      const sSusp = susp.companies[0]!;
      const sUnv = unv.companies[0]!;
      const revised = ok.find((p) => p.pendingRevisionName)!;
      expect(revised, "the catalog fixture carries a pending revision").toBeTruthy();
      const failures: string[] = [];
      const none = (where: string, text: string) => {
        for (const p of bad) if (text.includes(p.id) || text.includes(p.name)) failures.push(`${where}: lists ${p.name}`);
        for (const s of [sSusp, sUnv]) if (text.includes(`"${s.id}"`)) failures.push(`${where}: lists ${s.name}`);
        if (text.includes(revised.pendingRevisionName!)) failures.push(`${where}: shows the pending revision name`);
      };
      const get = async (url: string) => {
        const r = await page.request.get(url, { headers: ownIp() });
        if (r.status() !== 200) failures.push(`GET ${url}: ${r.status()}`);
        return r.text();
      };

      // Lists, search, facets, suggest, directory, home, related.
      const search = await get(`/api/v1/catalog/products?q=${term}&pageSize=48`);
      none("CATL-02", search);
      for (const p of ok) if (!search.includes(p.id)) failures.push(`CATL-02: missing ${p.name}`);
      none("SRCH-01", await get(`/api/v1/search/suggest?q=${term}&limit=10`));
      const dir = await get(`/api/v1/catalog/suppliers?q=${term}`);
      none("CATL-05", dir);
      none("CATL-01", await get("/api/v1/catalog/home"));
      none("CATL-04", await get(`/api/v1/catalog/products/${ok[0]!.id}/related`));
      none("CATL-07", await get(`/api/v1/catalog/suppliers/${sOk.id}/products?pageSize=48`));
      none("CATL-09", await get("/api/v1/catalog/featured-suppliers?limit=24"));
      // The pending revision's wording never matches and the product keeps its live name (BR-PRD-03).
      const live = await get(`/api/v1/catalog/products/${revised.id}`);
      expect(live).toContain(revised.name);
      none("CATL-03 revised", live);

      // Direct reads and pages.
      const unvProduct = unv.products[0]!;
      // BR-DISC-13 / B-61 (a), approved D-31: with FF_UNVERIFIED_PRODUCT_PAGE on the page opens with the grey notice and
      // every action off; with it off (production) it is 404. Either way it is never listed (checked above).
      const unverifiedPage = await flagOn("FF_UNVERIFIED_PRODUCT_PAGE");
      const r1 = await page.request.get(`/api/v1/catalog/products/${unvProduct.id}`, { headers: ownIp() });
      if (unverifiedPage) {
        const b1 = (await r1.json().catch(() => null)) as {
          notice?: string;
          actions?: Record<string, boolean>;
        } | null;
        if (r1.status() !== 200 || b1?.notice !== "supplier_unverified")
          failures.push(`CATL-03 unverified product: ${r1.status()} ${b1?.notice}, expected 200 supplier_unverified`);
        else if (Object.values(b1.actions ?? {}).some(Boolean))
          failures.push("CATL-03 unverified product: an action is on");
      } else if (r1.status() !== 404) {
        failures.push(`CATL-03 unverified product: ${r1.status()}, expected 404 (BR-DISC-13 off)`);
      }
      const p1 = await visit(page, unvProduct.path);
      const p1Expected = unverifiedPage ? 200 : 404;
      if (p1?.status() !== p1Expected) failures.push(`${unvProduct.path}: ${p1?.status()}, expected ${p1Expected}`);
      if (unverifiedPage) await expect(page.getByRole("button", { name: /Send Inquiry/i })).toHaveCount(0);
      const suspProduct = susp.products[0]!;
      await visit(page, suspProduct.path);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(page.getByRole("button", { name: /Send Inquiry/i })).toHaveCount(0);
      const s1 = await page.request.get(`/api/v1/catalog/suppliers/${sSusp.id}`, { headers: ownIp() });
      if (s1.status() !== 404) failures.push(`CATL-06 suspended: ${s1.status()}, expected 404 (BR-SUP-02)`);
      const sp = await visit(page, sSusp.profilePath!);
      if (sp?.status() !== 404) failures.push(`${sSusp.profilePath}: ${sp?.status()}, expected 404`);
      const u1 = await get(`/api/v1/catalog/suppliers/${sUnv.id}`);
      if (!u1.includes('"notice":"supplier_unverified"')) failures.push("CATL-06 unverified: no supplier_unverified notice");
      await visit(page, sUnv.profilePath!);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await visit(page, `/search?q=${term}`);
      await expect(page.getByTestId("search-loading")).toHaveCount(0, { timeout: 20_000 });
      for (const p of ok) await expect(page.getByTestId("search-results").getByText(p.name)).toBeVisible();
      for (const p of bad) await expect(page.getByText(p.name)).toHaveCount(0);

      // UPL-09 images: public owner 200, suspended / unverified owner 404.
      for (const id of ok[0]!.imageUploadIds) {
        const r = await page.request.get(`/api/v1/files/${id}`, { headers: ownIp() });
        if (r.status() !== 200) failures.push(`image of ${ok[0]!.name}: ${r.status()}, expected 200`);
      }
      for (const p of bad)
        for (const id of p.imageUploadIds) {
          const r = await page.request.get(`/api/v1/files/${id}`, { headers: ownIp() });
          if (r.status() !== 404) failures.push(`image of ${p.name}: ${r.status()}, expected 404`);
        }

      // Sitemap: catalog products present, the rest absent.
      const index = await (await page.request.get("/sitemap.xml", { headers: ownIp() })).text();
      let xml = "";
      for (const m of index.matchAll(/<loc>([^<]+)<\/loc>/g)) xml += await (await page.request.get(new URL(m[1]!).pathname, { headers: ownIp() })).text();
      for (const p of ok) if (!xml.includes(p.path)) failures.push(`sitemap: missing ${p.path}`);
      for (const p of bad) if (xml.includes(p.id)) failures.push(`sitemap: lists ${p.path}`);
      if (xml.includes(sSusp.id) || xml.includes(sUnv.id)) failures.push("sitemap: lists a non-listable supplier");

      // Buyer roles: viewer saves but may not inquire; manager inquires; nobody reaches a non-public target.
      const email = (role: string) => team.users.find((u) => u.role === role)!.email;
      const inquiry = (supplierId: string, productId: string) =>
        page.request.post("/api/v1/buyer/inquiries", {
          headers: origin(),
          data: { supplierId, productId, message: "Fictional QA inquiry from the test-support fixture run." },
        });
      await signInAs(page, email("viewer"));
      const save = await page.request.post("/api/v1/me/saved-items", {
        headers: origin(),
        data: { itemType: "product", itemId: ok[0]!.id },
      });
      if (save.status() !== 201) failures.push(`viewer SAVE-02: ${save.status()}, expected 201`);
      const v = await inquiry(sOk.id, ok[0]!.id);
      if (v.status() !== 403) failures.push(`viewer INQ-01: ${v.status()}, expected 403`);
      await signInAs(page, email("manager"));
      for (const p of bad) {
        const r = await inquiry(p.supplierId, p.id);
        if (r.status() !== 422) failures.push(`manager INQ-01 to ${p.name}: ${r.status()}, expected 422`);
      }
      const m = await inquiry(sOk.id, ok[0]!.id);
      if (m.status() !== 201) failures.push(`manager INQ-01: ${m.status()}, expected 201`);
      const buy = await page.request.patch("/api/v1/buyer/company", { headers: origin(), data: { version: 1, city: "Bremen" } });
      if (buy.status() !== 403) failures.push(`manager BUY-02: ${buy.status()}, expected 403`);
      await signInAs(page, email("owner"));
      const c = (await (await page.request.get("/api/v1/buyer/company")).json()) as { version: number };
      const own = await page.request.patch("/api/v1/buyer/company", { headers: origin(), data: { version: c.version, city: "Bremen" } });
      if (own.status() !== 200) failures.push(`owner BUY-02: ${own.status()}, expected 200`);
      // The supplier fixture owner is supplier-only: no saved items.
      await signInAs(page, cat.users[0]!.email);
      const sup = await page.request.get("/api/v1/me/saved-items?itemType=product");
      if (sup.status() !== 403) failures.push(`supplier-only SAVE-01: ${sup.status()}, expected 403`);

      expect(failures, failures.join("\n")).toEqual([]);
    } finally {
      const r = await page.request.post("/api/test-support/fixtures/reset", { headers: tsup(), data: { namespace: ns } });
      expect(r.status(), "TSUP-04 reset").toBe(200);
    }
  });
});
