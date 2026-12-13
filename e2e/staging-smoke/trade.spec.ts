// Staging smoke (T6-19, CTO D1) for the trade screens whose full specs build orders, inquiries, RFQs, shipments and
// disputes in the database and skip remotely. One TSUP-03 trade_world per worker; its records are built through the
// REAL product API (harness.ts), then each screen is opened for its role at 1280 and must render its heading with no
// error state, no sideways scroll and no axe violation. TSUP-04 removes the namespaces in afterAll.
import { expect, test, type BrowserContext, type Cookie, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { enrolledStaffSession } from "../auth/staff-api";
import {
  NEEDS_TSUP_SMOKE,
  TSUP_AVAILABLE,
  apiAs,
  buyerDispute,
  expectScreen,
  inTransitOrder,
  inquiry,
  releaseSmokeFixtures,
  rfq,
  smokeWidths,
  tradeWorld,
  type TradeWorld,
} from "./harness";

// One world per worker, shared by the file's tests in order (a failed test restarts the worker and builds a new one).
test.describe.configure({ mode: "default" });

let w: TradeWorld;
let ids: { inquiry: string; draftRfq: string; rfq: string; order: string; shipment: string; dispute: string };
const cookies: Partial<Record<"buyer" | "supplier" | StaffRole, Cookie[]>> = {};

async function sessionCookies(email: string): Promise<Cookie[]> {
  const api = await apiAs(email);
  try {
    return (await api.storageState()).cookies as Cookie[];
  } finally {
    await api.dispose();
  }
}

async function staffCookies(context: BrowserContext, role: StaffRole): Promise<Cookie[]> {
  const page = await context.newPage();
  await enrolledStaffSession(page, [role], `smk-${role}`);
  const c = await context.cookies();
  await context.clearCookies();
  await page.close();
  return c;
}

test.beforeAll(async ({ browser }) => {
  // Set first: the fixture world (TSUP calls paced under the staging rate limits) took over 100 s twice on staging.
  test.setTimeout(360_000);
  test.skip(!TSUP_AVAILABLE, NEEDS_TSUP_SMOKE);
  smokeWidths(1280);
  w = await tradeWorld("trade");
  const inq = await inquiry(w);
  const draft = await rfq(w, { publish: false });
  const published = await rfq(w, { publish: true });
  const order = await inTransitOrder(w);
  const dispute = await buyerDispute(w, order.orderId);
  ids = { inquiry: inq, draftRfq: draft.id, rfq: published.id, order: order.orderId, shipment: order.shipmentId, dispute };
  cookies.buyer = await sessionCookies(w.emails.buyerOwner);
  cookies.supplier = await sessionCookies(w.emails.supplierOwner);
  const use = test.info().project.use;
  const ctx = await browser.newContext({ baseURL: use.baseURL, ...(use.extraHTTPHeaders ? { extraHTTPHeaders: use.extraHTTPHeaders } : {}) });
  try {
    cookies.operations = await staffCookies(ctx, "operations");
    cookies.disputes = await staffCookies(ctx, "disputes");
  } finally {
    await ctx.close();
  }
});

test.afterAll(async () => {
  await releaseSmokeFixtures();
});

async function as(page: Page, who: keyof typeof cookies) {
  await page.context().addCookies(cookies[who]!);
}

test.describe("buyer screens", () => {
  test("@WF-014 RFQ create step 1 renders for the buyer owner", async ({ page }) => {
    await as(page, "buyer");
    await expectScreen(page, "/buyer/rfqs/new", "Create RFQ");
  });

  test("@WF-015 RFQ create step 2 (terms) renders for a saved draft", async ({ page }) => {
    await as(page, "buyer");
    await expectScreen(page, `/buyer/rfqs/new?draft=${ids.draftRfq}&step=2`, "Create RFQ");
    await expect(page.getByTestId("rfq-step-2")).toBeVisible();
  });

  test("@WF-018 quotation comparison renders for a published RFQ", async ({ page }) => {
    await as(page, "buyer");
    await expectScreen(page, `/buyer/rfqs/${ids.rfq}/compare`, /Compare/i);
  });

  test("@WF-019 inquiry thread renders the buyer's message", async ({ page }) => {
    await as(page, "buyer");
    await expectScreen(page, `/buyer/inquiries/${ids.inquiry}`, /\S/);
    await expect(page.getByText(`Please quote 2,000 ${w.term} jute totes`).first()).toBeVisible();
  });

  test("@WF-026 @WF-095 order detail with the proof-of-delivery panel of an In Transit order", async ({ page }) => {
    await as(page, "buyer");
    await expectScreen(page, `/buyer/orders/${ids.order}`, ids.order);
    await expect(page.getByTestId("delivery-confirmation")).toBeVisible();
  });

  test("@WF-027 shipment tracking renders the shipment", async ({ page }) => {
    await as(page, "buyer");
    await expectScreen(page, `/buyer/shipments/${ids.shipment}`, new RegExp(ids.shipment));
  });
});

test.describe("supplier screens", () => {
  test("@WF-044 inquiries list shows the buyer's inquiry", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, "/supplier/inquiries", "Inquiries");
    await expect(page.getByText(w.buyer.name).filter({ visible: true }).first()).toBeVisible();
  });

  test("@WF-045 inquiry detail renders the thread", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, `/supplier/inquiries/${ids.inquiry}`, w.buyer.name);
  });

  test("@WF-046 RFQ opportunities list renders", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, "/supplier/rfqs", "RFQ Marketplace");
  });

  test("@WF-047 quotation composer renders for a matching RFQ", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, `/supplier/quotations/new?rfq=${ids.rfq}`, "Quotation Composer");
  });

  test("@WF-048 quotations list renders", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, "/supplier/quotations", /Quotations/);
  });

  test("@WF-049 orders list shows the order", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, "/supplier/orders", "Orders");
    await expect(page.getByText(ids.order).filter({ visible: true }).first()).toBeVisible();
  });

  test("@WF-050 order detail renders", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, `/supplier/orders/${ids.order}`, ids.order);
  });

  test("@WF-051 shipping dashboard lists the shipment under In Transit", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, "/supplier/shipments", "Shipping");
    await expectScreen(page, "/supplier/shipments?tab=in_transit", "Shipping");
    await expect(page.getByText(ids.shipment).filter({ visible: true }).first()).toBeVisible();
  });

  test("@WF-052 shipment detail renders", async ({ page }) => {
    await as(page, "supplier");
    await expectScreen(page, `/supplier/shipments/${ids.shipment}`, `Shipment ${ids.shipment}`);
  });
});

test.describe("admin screens", () => {
  test("@WF-069 order detail renders for Operations", async ({ page }) => {
    await as(page, "operations");
    await expectScreen(page, `/admin/orders/${ids.order}`, ids.order);
  });

  test("@WF-098 shipment detail renders for Operations", async ({ page }) => {
    await as(page, "operations");
    await expectScreen(page, `/admin/shipments/${ids.shipment}`, ids.shipment);
  });

  test("@WF-107 dispute case detail renders for the Disputes team", async ({ page }) => {
    await as(page, "disputes");
    await expectScreen(page, `/admin/disputes/${ids.dispute}`, ids.dispute);
  });

  test("@WF-108 mediation workspace tab renders", async ({ page }) => {
    await as(page, "disputes");
    await expectScreen(page, `/admin/disputes/${ids.dispute}?tab=mediation`, ids.dispute);
  });

  test("@WF-109 resolution tab lists the outcome notices", async ({ page }) => {
    await as(page, "disputes");
    await expectScreen(page, `/admin/disputes/${ids.dispute}?tab=resolution`, ids.dispute);
    await expect(page.getByTestId("dispute-notices")).toBeVisible();
  });
});
