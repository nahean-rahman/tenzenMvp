// WF-024 buyer dashboard (`/buyer`, 04 §7, BDASH-01; T4-24), replacing the M2 placeholder: KPI tiles, "Needs your
// attention" (BDASH-01 items + the Draft orders in the cart, ORD-05), active orders, recent RFQs and inquiries, saved
// products with "Send inquiry" (SAVE-01, INQ-01) and recently viewed (RECV-01). Every figure is compared with the API's
// own answer for the same session (no hard-coded seed numbers). Order and shipment links follow FF_RELEASE_M4_ORDERS
// (D11; read from CFG-01, so the spec holds before and after T4-36 flips it). A new buyer sees the empty state, a
// Viewer sees the page without "New RFQ" and with "Send inquiry" disabled, a supplier-only user is denied, and a failed
// load shows the error state with Try Again. Fixtures are new and fictional; the seed buyer is only read.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  signIn,
  signInFresh,
} from "../supplier/helpers";

const token = () =>
  Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

function origin() {
  const base = test.info().project.use.baseURL ?? "http://localhost:3100";
  return { origin: new URL(base).origin };
}

type Dash = {
  kpis: Record<
    "activeInquiries" | "openRfqs" | "quotationsReceived" | "activeOrders" | "shipmentsInTransit",
    number
  >;
  needsAttention: { kind: string; entityId: string; href: string }[];
  activeOrders: { id: string }[];
  recentRfqs: { id: string }[];
  recentInquiries: { id: string }[];
  isNewBuyer: boolean;
};

async function dashboardApi(page: Page): Promise<Dash> {
  const res = await page.request.get("/api/v1/buyer/dashboard");
  expect(res.status()).toBe(200);
  return (await res.json()) as Dash;
}

async function ordersLive(page: Page): Promise<boolean> {
  const res = await page.request.get("/api/v1/config");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { features?: Record<string, boolean> };
  return body.features?.FF_RELEASE_M4_ORDERS === true;
}

const kpi = (page: Page, id: string) => page.getByTestId(id).getByTestId("kpi-value");
const loading = (page: Page, label: string) => page.getByRole("status").filter({ hasText: label });

/** One seeded, orderable USD product (read only) for a Draft in the cart. */
async function addAnyDraft(page: Page) {
  const rows = await db.product.findMany({
    where: {
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      currency: "USD",
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      OR: [{ priceType: "tiered" }, { priceMinMinor: { not: null } }],
    },
    select: { publicId: true, moq: true, supplier: { select: { publicId: true } } },
    orderBy: { publicId: "asc" },
    take: 40,
  });
  for (const r of rows) {
    const res = await page.request.post("/api/v1/buyer/orders", {
      headers: { ...origin(), "idempotency-key": randomUUID() },
      data: {
        supplierId: r.supplier.publicId,
        lines: [{ productId: r.publicId, quantity: Math.max(r.moq ?? 1, 1) }],
      },
    });
    if (res.status() === 201) return ((await res.json()) as { order: { id: string } }).order.id;
  }
  throw new Error("no orderable seed product");
}

test.describe("@WF-024 buyer dashboard", () => {
  test("@WF-024 the seed buyer's figures, attention list, orders and recent work match BDASH-01", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const api = await dashboardApi(page);
    const live = await ordersLive(page);
    await page.goto("/buyer");
    await expect(page).toHaveTitle("Buyer Dashboard | Tenzen.shop");
    const dash = page.getByTestId("buyer-dashboard");
    await expect(
      dash.getByRole("heading", { level: 1, name: /^Welcome back, Emma/ }),
    ).toBeVisible();
    // The M2 placeholder is gone.
    await expect(page.getByText("Your dashboard is coming soon")).toHaveCount(0);

    const tiles = {
      "kpi-inquiries": api.kpis.activeInquiries,
      "kpi-rfqs": api.kpis.openRfqs,
      "kpi-quotations": api.kpis.quotationsReceived,
      "kpi-orders": api.kpis.activeOrders,
      "kpi-shipments": api.kpis.shipmentsInTransit,
    };
    for (const [id, n] of Object.entries(tiles))
      await expect(kpi(page, id)).toHaveText(n.toLocaleString("en-US"));
    await expect(page.getByTestId("kpi-inquiries").getByRole("link")).toHaveAttribute(
      "href",
      "/buyer/inquiries",
    );
    await expect(page.getByTestId("kpi-orders").getByRole("link")).toHaveCount(live ? 1 : 0);
    await expect(page.getByTestId("kpi-shipments").getByRole("link")).toHaveCount(live ? 1 : 0);

    if (!api.isNewBuyer) {
      await expect(page.getByTestId("attention-item")).toHaveCount(api.needsAttention.length);
      await expect(page.getByTestId("active-order")).toHaveCount(api.activeOrders.length);
      await expect(page.getByTestId("recent-rfq")).toHaveCount(api.recentRfqs.length);
      await expect(page.getByTestId("recent-inquiry")).toHaveCount(api.recentInquiries.length);
      // D11: an order link only once the order pages are released; otherwise the id is plain text.
      const ref = page.getByTestId("order-ref").first();
      if (api.activeOrders.length) {
        if (live)
          await expect(ref).toHaveAttribute("href", `/buyer/orders/${api.activeOrders[0]!.id}`);
        else expect(await ref.evaluate((el) => el.tagName)).toBe("SPAN");
      }
      // Quotation items use the BDASH-01 link as served (T4-35b): the RFQ or inquiry thread that owns the quotation,
      // else the quotations list filtered by its id; never the page-less `/buyer/quotations/QT-…`.
      const quote = api.needsAttention.find((a) => a.kind !== "delivery_to_confirm");
      if (quote) {
        expect(quote.href).toMatch(
          /^\/buyer\/(rfqs\/RFQ-\d+|inquiries\/INQ-\d+|quotations\?q=QT-\d+)$/,
        );
        const link = page
          .locator(`[data-testid="attention-item"][data-kind="${quote.kind}"]`)
          .first()
          .getByRole("link");
        await expect(link).toHaveAttribute("href", quote.href);
        await link.click();
        await page.waitForURL((u) => `${u.pathname}${u.search}` === quote.href);
        await expect(page.getByText(/not found/i)).toHaveCount(0);
        await page.goto("/buyer");
        await expect(page.getByTestId("buyer-dashboard")).toBeVisible();
      }
    }
    await expect(page.getByTestId("new-rfq")).toHaveAttribute("href", "/buyer/rfqs/new");
    await expect(page.getByTestId("saved-products")).toBeVisible();
    await expect(page.getByTestId("recently-viewed")).toBeVisible();

    // UX-7 / UX-10 (T4-43): the rest of 04 §7 and the WF-024 Active Shipments, each from its own endpoint.
    await expect(page.getByTestId("new-rfq")).toHaveText("Post RFQ");
    await expect(page.getByTestId("find-suppliers")).toHaveAttribute("href", "/suppliers");
    const quick = page.getByTestId("quick-actions");
    await expect(quick.getByTestId("quick-post-rfq")).toHaveAttribute("href", "/buyer/rfqs/new");
    await expect(quick.getByTestId("quick-categories")).toHaveAttribute("href", "/#categories");
    await expect(quick.getByTestId("quick-support")).toHaveAttribute("href", "/buyer/support");
    const savedSup = (await (await page.request.get("/api/v1/me/saved-items?itemType=supplier&limit=4")).json()) as {
      items: { supplier: unknown }[];
    };
    await expect(page.getByTestId("saved-supplier")).toHaveCount(savedSup.items.filter((i) => i.supplier).length);
    if (live) {
      const ships = (await (await page.request.get("/api/v1/buyer/shipments?tab=active&limit=3")).json()) as {
        items: { id: string }[];
      };
      await expect(page.getByTestId("active-shipment")).toHaveCount(ships.items.length);
      await expect(page.getByTestId("track-all")).toHaveAttribute("href", "/buyer/shipments?tab=active");
      const recent = (await (await page.request.get("/api/v1/buyer/orders?sort=updated_desc&limit=5")).json()) as {
        items: { id: string }[];
      };
      await expect(page.getByTestId("activity-item")).toHaveCount(recent.items.length);
      if (recent.items.length)
        await expect(page.getByTestId("activity-item").first()).toHaveAttribute("data-order-id", recent.items[0]!.id);
      // UX-10: a Delivered order shows no ETA.
      for (const o of await page.locator('[data-testid="active-order"]').all())
        if ((await o.locator('[data-status="delivered"]').count()) > 0) await expect(o).not.toContainText("ETA");
    }
    // UX-9: Post RFQ is the one solid orange button; the saved product cards use the orange outline.
    await expect(page.getByTestId("saved-products").locator('[data-variant="primary"]')).toHaveCount(0);
    await expect(page.locator('main [data-variant="primary"]:visible')).toHaveCount(1);
    // A11Y-05: standalone record links are 44 px tall below md.
    if (page.viewportSize()!.width < 768 && live && api.activeOrders.length) {
      const box = await page.getByTestId("order-ref").first().boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // KPI tile → its list; New RFQ → the RFQ form.
    await page.getByTestId("kpi-inquiries").getByRole("link").click();
    await page.waitForURL((u) => u.pathname === "/buyer/inquiries");
    await page.goto("/buyer");
    await page.getByTestId("new-rfq").click();
    await page.waitForURL((u) => u.pathname === "/buyer/rfqs/new");
  });

  test("@WF-024 a new buyer sees the empty state; a Draft, a saved product and a viewed product show up", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(90_000);
    const u = await createUser({
      tag: `wf024-${token().slice(0, 6)}`,
      name: "Lena Fischer (fictional)",
      buyerCompany: true,
    });
    await signInFresh(page, u.email);
    await page.goto("/buyer");
    await expect(page.getByRole("heading", { level: 1, name: "Welcome back, Lena" })).toBeVisible();
    const empty = page.getByTestId("dashboard-new-buyer");
    await expect(empty).toContainText("Start sourcing");
    await expect(empty.getByRole("link", { name: "Browse Products" })).toHaveAttribute(
      "href",
      "/search",
    );
    for (const id of ["kpi-inquiries", "kpi-rfqs", "kpi-quotations", "kpi-orders", "kpi-shipments"])
      await expect(kpi(page, id)).toHaveText("0");
    await expect(page.getByTestId("saved-empty")).toBeVisible();
    await expect(page.getByTestId("recent-empty")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // A Draft order in the cart (ORD-01) needs attention.
    await addAnyDraft(page);
    const product = await db.product.findFirstOrThrow({
      where: {
        status: "approved",
        archivedAt: null,
        deletedAt: null,
        supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      },
      select: { publicId: true, name: true, slug: true },
      orderBy: { publicId: "asc" },
    });
    // SAVE-02 save it, then open its page (RECV-01 records the view).
    const save = await page.request.post("/api/v1/me/saved-items", {
      headers: origin(),
      data: { itemType: "product", itemId: product.publicId },
    });
    expect([200, 201], await save.text()).toContain(save.status());
    await page.goto(`/p/${product.slug}-${product.publicId}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goto("/buyer");
    await expect(page.getByTestId("dashboard-new-buyer")).toHaveCount(0);
    const drafts = page.getByTestId("attention-drafts");
    await expect(drafts).toContainText("1 Draft order in your cart");
    if (await ordersLive(page))
      await expect(drafts.getByRole("link")).toHaveAttribute("href", "/buyer/orders/new?from=cart");
    await expect(page.getByTestId("active-orders-empty")).toBeVisible();
    const saved = page.getByTestId("saved-products");
    await expect(saved.getByRole("heading", { name: product.name })).toBeVisible();
    await expect(saved.getByRole("link", { name: /View All 1/ })).toHaveAttribute(
      "href",
      "/buyer/saved?tab=products",
    );
    await expect(page.getByTestId("recent-view").first()).toContainText(product.name);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Send inquiry from a saved product opens the shared inquiry dialog (INQ-01).
    await saved
      .getByRole("button", { name: /Contact Supplier/ })
      .first()
      .click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(product.name);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });

  test("@WF-024 a Viewer sees the dashboard without New RFQ and with Send inquiry disabled", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const owner = await createUser({ tag: `wf024o-${token().slice(0, 6)}`, buyerCompany: true });
    const m = await db.membership.findFirstOrThrow({
      where: { userId: owner.id, companyKind: "buyer" },
    });
    const v = await createUser({
      tag: `wf024v-${token().slice(0, 6)}`,
      name: "Jonas Weber (fictional)",
    });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: v.id,
        companyKind: "buyer",
        buyerCompanyId: m.buyerCompanyId,
        role: "viewer",
      },
    });
    await signInFresh(page, v.email);
    const product = await db.product.findFirstOrThrow({
      where: {
        status: "approved",
        archivedAt: null,
        deletedAt: null,
        supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      },
      select: { publicId: true, name: true },
      orderBy: { publicId: "desc" },
    });
    const save = await page.request.post("/api/v1/me/saved-items", {
      headers: origin(),
      data: { itemType: "product", itemId: product.publicId },
    });
    expect([200, 201], await save.text()).toContain(save.status());

    await page.goto("/buyer");
    await expect(
      page.getByRole("heading", { level: 1, name: "Welcome back, Jonas" }),
    ).toBeVisible();
    await expect(page.getByTestId("new-rfq")).toHaveCount(0);
    const send = page
      .getByTestId("saved-products")
      .getByRole("button", { name: /Contact Supplier/ })
      .first();
    await expect(send).toHaveAttribute("aria-disabled", "true");
    await expectNoAxeViolations(page);
  });

  test("@WF-024 loading, then a failed load shows the error state; Try Again recovers", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    let mode: "slow" | "fail" | "pass" = "slow";
    await page.route("**/api/v1/buyer/dashboard", async (route) => {
      if (mode === "slow") {
        await new Promise((r) => setTimeout(r, 1500));
        return route.continue();
      }
      if (mode === "fail")
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf024" },
          }),
        });
      return route.continue();
    });
    await page.goto("/buyer");
    await expect(loading(page, "Loading your dashboard")).toBeVisible();
    await expect(page.getByTestId("kpi-inquiries")).toBeVisible();

    mode = "fail";
    await page.reload();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your dashboard");
    await expect(err).toContainText("req_wf024");
    // The rest of the page (saved products, recently viewed) stays usable.
    await expect(page.getByTestId("saved-products")).toBeVisible();
    await expectNoAxeViolations(page);
    mode = "pass";
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("kpi-inquiries")).toBeVisible();
    await expect(page.getByTestId("load-error")).toHaveCount(0);
  });

  test("@WF-024 guests sign in; supplier-only users are denied", async ({ page }) => {
    await page.goto("/buyer");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer$/);
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/buyer");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("buyer-dashboard")).toHaveCount(0);
    expect((await page.request.get("/api/v1/buyer/dashboard")).status()).toBe(403);
    await expectNoAxeViolations(page);
  });
});
