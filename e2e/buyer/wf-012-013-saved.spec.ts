// WF-012 saved products / suppliers (`/buyer/saved?tab=products|suppliers`), WF-013 saved searches and filter sets
// (`?tab=searches`, D-10, FF_SAVED_SEARCHES on outside production) and `/buyer/recent` (T2-23; SAVE-01..07,
// RECV-01/02). Covers: guest sign-in redirect, supplier-only and staff denied (page and API 403), buyer owner /
// manager / viewer (viewer: Send Inquiry disabled with the reason), empty states (seed buyers Daniel Brooks BUY-2002
// and Lena Fischer have none), list from SAVE-01, unsave with focus on the next card and Undo, a non-public product
// omitted and back once public (BR-DISC-02), run a saved search (opens the stored query, SAVE-06 markSeen), rename
// with validation, alerts toggle, delete with confirmation and focus, the alert deep link, cross-user 404, recently
// viewed newest first, axe and horizontal overflow at every project width. Journeys that change data use their own
// fictional buyer and fixture supplier in the run's throwaway database and skip remotely (NEEDS_DB).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import {
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pickOption,
  jutebagsCategory,
  originHeader,
  signIn,
  signInFresh,
} from "../supplier/helpers";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const EMPTY_OWNER = "daniel.brooks@example.test"; // BUY-2002 owner, no saved items / searches / views in the seed
const EMPTY_VIEWER = "lena.fischer@example.test"; // BUY-2001 viewer, none either
const WIDE = "chromium-1280";

// Own client IP per test: public and account pages share the per-IP rate classes (QA T2-28/T2-29).
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

type BuyerRole = "owner" | "manager" | "viewer";

// A supplier archiving a product (PRD archive) takes it off every public surface (BR-DISC-05).
const ARCHIVED = {
  status: "archived",
  archivedAt: new Date(),
  archivedFromStatus: "approved",
} as const;
const RESTORED = { status: "approved", archivedAt: null, archivedFromStatus: null } as const;

/** A fresh fictional buyer with the given role in its own company, signed in on `page`. */
async function freshBuyer(page: Page, tag: string, role: BuyerRole = "owner") {
  const u = await createUser({ tag, name: "Ines Moreau (fictional)", buyerCompany: true });
  if (role !== "owner") {
    await db.membership.updateMany({
      where: { userId: u.id, companyKind: "buyer" },
      data: { role },
    });
  }
  await signInFresh(page, u.email);
  return u;
}

/** A fictional active, verified supplier with `count` approved products in the seeded Jute Bags leaf (all public). */
async function fixtureSupplier(count = 2) {
  const tag = randomUUID().slice(0, 8);
  const { sub } = await jutebagsCategory();
  const supplier = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Saved Fixture ${tag} Ltd (fictional)`,
      slug: `saved-fixture-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Khulna",
      district: "Khulna",
      exportMarkets: ["EU"],
      onboardingCompletedAt: new Date(),
    },
  });
  const products = [];
  for (let i = 0; i < count; i++) {
    products.push(
      await db.product.create({
        data: {
          id: randomUUID(),
          supplierId: supplier.id,
          categoryId: sub.id,
          name: `Saved fixture jute tote ${tag} ${i + 1}`,
          slug: `saved-fixture-jute-tote-${tag}-${i + 1}`,
          currency: "USD",
          priceType: "range",
          priceMinMinor: 150n,
          priceMaxMinor: 210n,
          moq: 500,
          unit: "pc",
          stockType: "made_to_order",
          leadTimeDays: 30,
          exportMarkets: ["EU"],
          incoterms: ["FOB"],
          certifications: [],
          status: "approved",
          publishedAt: new Date(),
        },
      }),
    );
  }
  return { supplier, products, sub };
}

async function apiSave(page: Page, itemType: "product" | "supplier", itemId: string) {
  const res = await page.request.post("/api/v1/me/saved-items", {
    headers: originHeader(page),
    data: { itemType, itemId },
  });
  expect(res.status(), `save ${itemId}`).toBe(201);
  return (await res.json()) as { id: string };
}

async function apiSavedSearch(
  page: Page,
  body: {
    name: string;
    kind: "search" | "filter_set";
    query: Record<string, unknown>;
    alertsEnabled?: boolean;
  },
) {
  const res = await page.request.post("/api/v1/me/saved-searches", {
    headers: originHeader(page),
    data: { alertsEnabled: false, ...body },
  });
  expect(res.status(), `create saved search ${body.name}`).toBe(201);
  return (await res.json()) as { id: string; name: string };
}

const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

async function openTab(page: Page, tab: "products" | "suppliers" | "searches", extra = "") {
  await page.goto(`/buyer/saved?tab=${tab}${extra}`);
  const panel = tab === "searches" ? "saved-searches" : `saved-${tab}`;
  await expect(page.getByTestId(panel)).toBeVisible();
}

// ---- access ---------------------------------------------------------------------------------------------------------

test.describe("@WF-012 @WF-013 access", () => {
  test("@WF-012 guests are sent to sign in for saved and recent; supplier-only users are denied", async ({
    page,
  }) => {
    await page.goto("/buyer/saved?tab=searches");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Fsaved/);
    await page.goto("/buyer/recent");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Frecent/);

    await signIn(page, SUPPLIER_OWNER);
    for (const path of ["/buyer/saved", "/buyer/saved?tab=searches", "/buyer/recent"]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied"), path).toBeVisible();
      await expect(page.getByTestId("saved-products")).toHaveCount(0);
      await expect(page.getByTestId("recent-list")).toHaveCount(0);
    }
    for (const api of [
      "/api/v1/me/saved-items?itemType=product",
      "/api/v1/me/saved-searches",
      "/api/v1/me/recently-viewed",
    ]) {
      expect((await page.request.get(api)).status(), api).toBe(403);
    }
    await expectNoAxeViolations(page);
  });

  test("@WF-013 staff-only users are denied the screens and the API (403)", async ({ page }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.skip(test.info().project.name !== WIDE, "role boundary, one width is enough");
    await isolateClient(page);
    await enrolledStaffSession(page, ["support"], "wf012-staff");
    await page.goto("/buyer/saved?tab=searches");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await page.goto("/buyer/recent");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/me/saved-items?itemType=product")).status()).toBe(403);
    expect((await page.request.get("/api/v1/me/saved-searches")).status()).toBe(403);
  });

  test("@WF-012 another buyer's saved item and saved search are 404 (ownership SELF)", async ({
    browser,
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "ownership boundary, one width is enough");
    const f = await fixtureSupplier(1);
    await freshBuyer(page, "wf012-a");
    const saved = await apiSave(page, "product", f.products[0]!.publicId);
    const search = await apiSavedSearch(page, {
      name: "Owner A search",
      kind: "search",
      query: { type: "products", q: "jute" },
    });
    const other = await browser.newPage();
    try {
      await freshBuyer(other, "wf012-b");
      expect(
        (
          await other.request.delete(`/api/v1/me/saved-items/${saved.id}`, {
            headers: originHeader(other),
          })
        ).status(),
      ).toBe(404);
      expect(
        (
          await other.request.patch(`/api/v1/me/saved-searches/${search.id}`, {
            headers: originHeader(other),
            data: { name: "x" },
          })
        ).status(),
      ).toBe(404);
      expect(
        (
          await other.request.delete(`/api/v1/me/saved-searches/${search.id}`, {
            headers: originHeader(other),
          })
        ).status(),
      ).toBe(404);
      // B's deep link to A's search shows "no longer available", never A's data.
      await openTab(other, "searches", `&search=${search.id}`);
      await expect(other.getByTestId("saved-search-missing")).toBeVisible();
      await expect(other.getByTestId("saved-searches")).not.toContainText("Owner A search");
    } finally {
      await other.close();
    }
    // A still has both.
    const mine = await (await page.request.get("/api/v1/me/saved-items?itemType=product")).json();
    expect(mine.counts.products).toBe(1);
  });
});

// ---- empty states (seed accounts with nothing saved; also run remotely) ---------------------------------------------

test.describe("@WF-012 @WF-013 empty states", () => {
  test("@WF-012 an owner with nothing saved sees the empty products, suppliers and recent states", async ({
    page,
  }) => {
    await signIn(page, EMPTY_OWNER);
    const api = await (await page.request.get("/api/v1/me/saved-items?itemType=product")).json();
    expect(api.counts).toEqual({ products: 0, suppliers: 0 });

    await openTab(page, "products");
    await expect(page.getByRole("heading", { level: 1, name: "Saved Products" })).toBeVisible();
    await expect(page.getByTestId("saved-nav").locator('a[aria-current="page"]')).toHaveAttribute(
      "href",
      "/buyer/saved?tab=products",
    );
    await expect(page.getByRole("heading", { name: "No saved products yet" })).toBeVisible();
    await expect(page.getByTestId("saved-empty-cta")).toHaveAttribute(
      "href",
      "/search?type=products",
    );
    await expect(page.getByTestId("saved-count")).toHaveText(/^0 products saved\.$/);
    // FF_SAVED_LISTS is off (B-38): no lists, Compare or Post RFQ from Saved.
    await expect(page.getByTestId("buyer-saved")).not.toContainText(/Compare Selected|Post RFQ/);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("saved-tab-suppliers").click();
    await expect(page).toHaveURL(/tab=suppliers/);
    await expect(page.getByRole("heading", { level: 1, name: "Saved Suppliers" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No saved suppliers yet" })).toBeVisible();
    await expect(page.getByTestId("saved-empty-cta")).toHaveAttribute("href", "/suppliers");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.goto("/buyer/recent");
    await expect(page.getByRole("heading", { level: 1, name: "Recently Viewed" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No recently viewed products" })).toBeVisible();
    await expect(page.getByTestId("recent-empty-cta")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-013 a viewer with no saved searches sees the empty searches tab and filter sets", async ({
    page,
  }) => {
    await signIn(page, EMPTY_VIEWER);
    const api = await (await page.request.get("/api/v1/me/saved-searches")).json();
    expect(api.items).toEqual([]);
    await openTab(page, "searches");
    await expect(
      page.getByRole("heading", { level: 1, name: "Saved Searches & Filters" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "No saved searches yet" })).toBeVisible();
    await expect(page.getByTestId("filter-sets-empty")).toBeVisible();
    // Spec 10 / R-2: the empty filter sets section offers the next step.
    await expect(page.getByTestId("filter-sets-empty-cta")).toHaveAttribute(
      "href",
      "/search?type=products",
    );
    await expect(page.getByTestId("saved-search-new-link")).toHaveAttribute(
      "href",
      "/search?type=products",
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

// ---- WF-012 saved products and suppliers ----------------------------------------------------------------------------

test.describe("@WF-012 saved products and suppliers", () => {
  test("@WF-012 products sort by Recently Saved or Price: Low to High (SAVE-01 sort, review R-3)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const f = await fixtureSupplier(3);
    const prices = [900n, 100n, 500n];
    for (const [i, p] of f.products.entries())
      await db.product.update({
        where: { id: p.id },
        data: { priceMinMinor: prices[i]!, priceMaxMinor: prices[i]! + 50n },
      });
    await freshBuyer(page, "wf012-sort");
    for (const p of f.products) await apiSave(page, "product", p.publicId);
    await openTab(page, "products");
    const items = page.getByTestId("saved-item");
    const ids = () => items.evaluateAll((els) => els.map((e) => e.getAttribute("data-item-id")));
    const [p0, p1, p2] = f.products.map((p) => p.publicId);
    await expect.poll(ids).toEqual([p2, p1, p0]);
    await expect(page.getByTestId("saved-count")).toContainText("Most recently saved first.");
    await pickOption(page, "Sort by", "Price: Low to High");
    await expect.poll(ids).toEqual([p1, p2, p0]);
    await expect(page.getByTestId("saved-count")).toContainText("Lowest price first.");
    await expect(page.getByRole("combobox", { name: "Sort by" })).toBeFocused();
    await pickOption(page, "Sort by", "Recently Saved");
    await expect.poll(ids).toEqual([p2, p1, p0]);
    // Suppliers keep the saved order: no sort control there.
    await openTab(page, "suppliers");
    await expect(page.getByTestId("saved-sort")).toHaveCount(0);
  });

  test("@WF-012 list from SAVE-01, unsave with focus on the next card, Undo, then the empty state", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const f = await fixtureSupplier(3);
    await freshBuyer(page, "wf012-list");
    // Saved oldest → newest, so the list (newest first) is product 3, 2, 1.
    for (const p of f.products) await apiSave(page, "product", p.publicId);
    await openTab(page, "products");
    const items = page.getByTestId("saved-item");
    await expect(items).toHaveCount(3);
    await expect(page.getByTestId("saved-count")).toHaveText(
      "3 products saved. Most recently saved first.",
    );
    const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-item-id")));
    expect(ids).toEqual([
      f.products[2]!.publicId,
      f.products[1]!.publicId,
      f.products[0]!.publicId,
    ]);
    // Card content and actions: title links to the PDP, Contact Supplier (the product-card inquiry label, UX-10)
    // enabled for the owner.
    const first = items.first();
    await expect(first.getByRole("heading", { level: 2, name: f.products[2]!.name })).toBeVisible();
    await expect(first.getByRole("link", { name: f.products[2]!.name })).toHaveAttribute(
      "href",
      `/p/${f.products[2]!.slug}-${f.products[2]!.publicId}`,
    );
    await expect(first.getByRole("button", { name: "Contact Supplier" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Unsave the middle card: it goes, focus moves to the next card's title, the count drops, Undo is offered.
    const middle = f.products[1]!;
    const heart = page.getByRole("button", { name: `Save ${middle.name}` });
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await heart.click();
    await expect(
      page.locator(`[data-testid="saved-item"][data-item-id="${middle.publicId}"]`),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: f.products[0]!.name })).toBeFocused();
    await expect(page.getByTestId("saved-count")).toHaveText(
      "2 products saved. Most recently saved first.",
    );
    const api = await (await page.request.get("/api/v1/me/saved-items?itemType=product")).json();
    expect(api.counts.products).toBe(2);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(
      page.locator(`[data-testid="saved-item"][data-item-id="${middle.publicId}"]`),
    ).toHaveCount(1);
    await expect(page.getByRole("link", { name: middle.name })).toBeFocused();
    await expect(page.getByTestId("saved-count")).toHaveText(
      "3 products saved. Most recently saved first.",
    );

    // The last card removed: the empty state takes focus (never <body>).
    for (const p of f.products) {
      await page.getByRole("button", { name: `Save ${p.name}` }).click();
      await expect(
        page.locator(`[data-testid="saved-item"][data-item-id="${p.publicId}"]`),
      ).toHaveCount(0);
    }
    await expect(page.getByRole("heading", { name: "No saved products yet" })).toBeVisible();
    await expect(page.locator("[data-focus-empty]")).toBeFocused();
    const after = await (await page.request.get("/api/v1/me/saved-items?itemType=product")).json();
    expect(after.counts.products).toBe(0);
  });

  test("@WF-012 saved suppliers tab lists the supplier card and unsaves it (spec 03 §C)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const f = await fixtureSupplier(1);
    await freshBuyer(page, "wf012-sup");
    await apiSave(page, "supplier", f.supplier.publicId);
    await apiSave(page, "product", f.products[0]!.publicId);
    await openTab(page, "suppliers");
    const items = page.getByTestId("saved-item");
    await expect(items).toHaveCount(1);
    await expect(items.first()).toHaveAttribute("data-item-id", f.supplier.publicId);
    await expect(page.getByTestId("saved-count")).toHaveText(
      "1 supplier saved. Most recently saved first.",
    );
    await expect(items.first().getByRole("button", { name: "Send Inquiry" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await items
      .first()
      .getByRole("button", { name: /^Save / })
      .click();
    await expect(page.getByRole("heading", { name: "No saved suppliers yet" })).toBeVisible();
    // The product stays saved: the tabs are separate lists.
    const api = await (await page.request.get("/api/v1/me/saved-items?itemType=product")).json();
    expect(api.counts).toEqual({ products: 1, suppliers: 0 });
  });

  test("@WF-012 a product that is no longer public is omitted, and comes back when public again (BR-DISC-02)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "visibility rule, one width is enough");
    const f = await fixtureSupplier(2);
    await freshBuyer(page, "wf012-hidden");
    for (const p of f.products) await apiSave(page, "product", p.publicId);
    const hidden = f.products[0]!;
    await db.product.update({ where: { id: hidden.id }, data: ARCHIVED });
    try {
      await openTab(page, "products");
      await expect(page.getByTestId("saved-item")).toHaveCount(1);
      await expect(page.locator(`[data-item-id="${hidden.publicId}"]`)).toHaveCount(0);
      await expect(page.getByTestId("saved-count")).toHaveText(/^1 product saved\./);
      // A suspended supplier hides its products and itself too (BR-SUP-01).
      await db.supplierCompany.update({
        where: { id: f.supplier.id },
        data: { status: "suspended" },
      });
      await page.reload();
      await expect(page.getByRole("heading", { name: "No saved products yet" })).toBeVisible();
      await db.supplierCompany.update({ where: { id: f.supplier.id }, data: { status: "active" } });
    } finally {
      await db.product.update({ where: { id: hidden.id }, data: RESTORED });
    }
    await page.reload();
    await expect(page.getByTestId("saved-item")).toHaveCount(2);
  });

  test("@WF-012 manager and viewer see their own saved products; the viewer's Contact Supplier is disabled", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "role states, one width is enough");
    const f = await fixtureSupplier(1);
    for (const role of ["manager", "viewer"] as const) {
      await page.context().clearCookies();
      await freshBuyer(page, `wf012-${role}`, role);
      await apiSave(page, "product", f.products[0]!.publicId);
      await openTab(page, "products");
      const trigger = page
        .getByTestId("saved-item")
        .first()
        .getByRole("button", { name: "Contact Supplier" });
      if (role === "viewer") {
        await expect(trigger).toHaveAttribute("aria-disabled", "true");
        const describedBy = await trigger.getAttribute("aria-describedby");
        await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(/role is Viewer/);
      } else {
        await expect(trigger).not.toHaveAttribute("aria-disabled", "true");
        await trigger.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
      // Both may unsave (account.saved.manage).
      await page.getByRole("button", { name: `Save ${f.products[0]!.name}` }).click();
      await expect(page.getByRole("heading", { name: "No saved products yet" })).toBeVisible();
    }
  });

  test("@WF-012 a failed list load shows the error with a reference and Try Again", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "error state, one width is enough");
    await freshBuyer(page, "wf012-error");
    let fail = true;
    await page.route("**/api/v1/me/saved-items?*", async (route) => {
      if (!fail) return route.continue();
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "x-request-id": "req_test_saved" },
        body: JSON.stringify({
          error: { code: "INTERNAL", message: "x", requestId: "req_test_saved" },
        }),
      });
    });
    await page.goto("/buyer/saved?tab=products");
    const error = page.getByTestId("load-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("req_test_saved");
    fail = false;
    await error.getByRole("button", { name: /Try Again/i }).click();
    await expect(page.getByRole("heading", { name: "No saved products yet" })).toBeVisible();
  });
});

// ---- WF-013 saved searches and filter sets --------------------------------------------------------------------------

test.describe("@WF-013 saved searches and filter sets", () => {
  test("@WF-013 list, chips, new matches; Run opens the stored search and marks it seen", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const { sub } = await jutebagsCategory();
    await freshBuyer(page, "wf013-run");
    const search = await apiSavedSearch(page, {
      name: "Jute totes, verified",
      kind: "search",
      query: { type: "products", q: "jute tote", verification: ["verified"], moqMax: 5000 },
      alertsEnabled: true,
    });
    await apiSavedSearch(page, {
      name: "Knit suppliers",
      kind: "search",
      query: { type: "suppliers", q: "knit" },
    });
    const set = await apiSavedSearch(page, {
      name: "Jute bags under 2,000 MOQ",
      kind: "filter_set",
      query: { type: "products", category: sub.slug, moqMax: 2000 },
    });
    await db.savedSearch.update({ where: { id: search.id }, data: { newMatchCount: 4 } });

    await openTab(page, "searches");
    await expect(
      page.getByRole("heading", { level: 1, name: "Saved Searches & Filters" }),
    ).toBeVisible();
    const rows = visible(page, "saved-search-row");
    await expect(rows).toHaveCount(2);
    const table = page.getByTestId("saved-searches");
    await expect(table).toContainText("Jute totes, verified");
    await expect(table).toContainText("“jute tote”");
    await expect(table).toContainText("MOQ ≤ 5,000");
    await expect(table).toContainText("Verified");
    const badge = (id: string) =>
      page
        .locator(`[data-testid="saved-search-new"][data-search-id="${id}"]`)
        .filter({ visible: true });
    await expect(badge(search.id)).toHaveText("4 new");
    // Alerts are offered for product searches only (BR-DISC-17).
    await expect(table).toContainText("Product searches only");
    await expect(visible(page, "saved-search-alerts")).toHaveCount(1);
    // Filter sets: the category chip shows the category name; Apply opens /search with the stored filters.
    const sets = page.getByTestId("filter-set");
    await expect(sets).toHaveCount(1);
    await expect(sets.first()).toContainText(sub.name);
    await expect(sets.first().getByTestId("saved-search-run")).toHaveAttribute(
      "href",
      `/search?type=products&category=${sub.slug}&moqMax=2000`,
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const run = page
      .locator(`[data-testid="saved-search-row"][data-search-id="${search.id}"]`)
      .filter({ visible: true })
      .getByTestId("saved-search-run");
    await expect(run).toHaveAttribute(
      "href",
      "/search?q=jute+tote&type=products&verification=verified&moqMax=5000",
    );
    await run.click();
    await expect(page).toHaveURL(
      /\/search\?q=jute\+tote&type=products&verification=verified&moqMax=5000$/,
    );
    await expect
      .poll(async () => {
        const r = await (await page.request.get("/api/v1/me/saved-searches?kind=search")).json();
        const s = r.items.find((x: { id: string }) => x.id === search.id);
        return { n: s.newMatchCount, seen: s.lastSeenAt !== null };
      })
      .toEqual({ n: 0, seen: true });
    // Back on the tab, the badge reads 0 new and Last Run has a date.
    await openTab(page, "searches");
    await expect(badge(search.id)).toHaveText("0 new");
    expect(set.id).toBeTruthy();
  });

  test("@WF-013 alerts toggle, rename with validation, delete with confirmation and focus", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, "wf013-edit");
    const a = await apiSavedSearch(page, {
      name: "Laminated jute bags",
      kind: "search",
      query: { type: "products", q: "laminated jute" },
    });
    const b = await apiSavedSearch(page, {
      name: "Cotton tote bags",
      kind: "search",
      query: { type: "products", q: "cotton tote" },
    });
    await openTab(page, "searches");
    await expect(visible(page, "saved-search-row")).toHaveCount(2);

    // Alerts on (SAVE-06), persisted.
    const alerts = page
      .locator(`[data-testid="saved-search-alerts"][data-search-id="${a.id}"]`)
      .filter({ visible: true })
      .getByRole("switch");
    await expect(alerts).toHaveAttribute("aria-checked", "false");
    await alerts.click();
    await expect(alerts).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(async () => {
        const r = await (await page.request.get("/api/v1/me/saved-searches")).json();
        return r.items.find((x: { id: string }) => x.id === a.id).alertsEnabled;
      })
      .toBe(true);

    // Rename: empty name is refused in the dialog; a new name is saved and focus returns to the opener.
    const rowA = page
      .locator(`[data-testid="saved-search-row"][data-search-id="${a.id}"]`)
      .filter({ visible: true });
    const rename = rowA.getByTestId("saved-search-rename");
    await rename.click();
    const dialog = page.getByRole("dialog", { name: "Rename saved search" });
    await expect(dialog).toBeVisible();
    const input = dialog.getByTestId("rename-input");
    await expect(input).toBeFocused();
    await input.fill("   ");
    await dialog.getByTestId("rename-save").click();
    await expect(dialog).toContainText("Enter a name.");
    await expect(input).toBeFocused();
    await expectNoAxeViolations(page);
    await input.fill("Laminated jute bags, EU");
    await dialog.getByTestId("rename-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("saved-searches")).toContainText("Laminated jute bags, EU");
    await expect(rename).toBeFocused();

    // Delete asks first: Cancel keeps it; Delete removes it and focus moves to the remaining row.
    const del = rowA.getByTestId("saved-search-delete");
    await del.click();
    const confirm = page.getByRole("alertdialog", { name: /Delete “Laminated jute bags, EU”\?/ });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(visible(page, "saved-search-row")).toHaveCount(2);
    await del.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete Search" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(visible(page, "saved-search-row")).toHaveCount(1);
    await expect(
      page.locator(`[data-search-title="${b.id}"]`).filter({ visible: true }),
    ).toBeFocused();
    const r = await (await page.request.get("/api/v1/me/saved-searches")).json();
    expect(r.items.map((x: { id: string }) => x.id)).toEqual([b.id]);

    // The last one deleted: the empty state takes focus.
    await visible(page, "saved-search-delete").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete Search" }).click();
    await expect(page.getByRole("heading", { name: "No saved searches yet" })).toBeVisible();
    await expect(page.locator('[data-item-id="empty-searches"]')).toBeFocused();
  });

  test("@WF-013 the alert deep link focuses and marks the saved search; an unknown id says it is gone", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, "wf013-deep");
    const s = await apiSavedSearch(page, {
      name: "Alerted jute search",
      kind: "search",
      query: { type: "products", q: "jute" },
      alertsEnabled: true,
    });
    await db.savedSearch.update({ where: { id: s.id }, data: { newMatchCount: 2 } });
    // The CRON-09 notification link: /buyer/saved?tab=searches&search=<id>.
    await openTab(page, "searches", `&search=${s.id}`);
    await expect(visible(page, "saved-search-highlight")).toHaveText("From your alert");
    await expect(
      page.locator(`[data-search-title="${s.id}"]`).filter({ visible: true }),
    ).toBeFocused();
    await expect(page.getByTestId("saved-search-missing")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await openTab(page, "searches", `&search=${randomUUID()}`);
    await expect(page.getByTestId("saved-search-missing")).toBeVisible();
    await expect(visible(page, "saved-search-row")).toHaveCount(1);
  });
});

// ---- recently viewed ------------------------------------------------------------------------------------------------

test.describe("@WF-012 recently viewed", () => {
  test("@WF-012 /buyer/recent lists RECV-01 newest first with the save heart, and omits hidden products", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const f = await fixtureSupplier(2);
    await freshBuyer(page, "wf012-recent");
    for (const p of f.products) {
      const res = await page.request.post("/api/v1/me/recently-viewed", {
        headers: originHeader(page),
        data: { productId: p.publicId },
      });
      expect(res.status()).toBe(204);
    }
    await page.goto("/buyer/recent");
    const items = page.getByTestId("recent-item");
    await expect(items).toHaveCount(2);
    const ids = await items.evaluateAll((els) => els.map((e) => e.getAttribute("data-item-id")));
    expect(ids).toEqual([f.products[1]!.publicId, f.products[0]!.publicId]);
    await expect(items.first()).toContainText("Viewed");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Save from the recent list (SAVE-02): it appears under Saved products.
    const heart = page.getByRole("button", { name: `Save ${f.products[1]!.name}` });
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    const saved = await (await page.request.get("/api/v1/me/saved-items?itemType=product")).json();
    expect(saved.items.map((i: { itemId: string }) => i.itemId)).toEqual([f.products[1]!.publicId]);

    // A product that stopped being public is omitted (BR-DISC-02).
    await db.product.update({ where: { id: f.products[0]!.id }, data: ARCHIVED });
    await page.reload();
    await expect(page.getByTestId("recent-item")).toHaveCount(1);
  });
});
