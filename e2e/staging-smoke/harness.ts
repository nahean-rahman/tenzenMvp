// Staging smoke harness (T6-19, CTO decision D1). D1 counts a screen as re-verified on staging only when at least one
// of its `@WF` tests ran and passed there. The full specs of some screens still build their records in the database
// and skip remotely (NEEDS_DB), so these smokes give every such screen one test that runs against staging: it signs in
// as a test-support fixture (TSUP-03 trade_world / staff, TSUP-05), builds the record it needs through the REAL product
// API (orders, inquiries, RFQs, shipments, disputes), opens the route and checks it renders its heading with no error
// state, no horizontal overflow and no axe violation. TSUP-04 removes every namespace in afterAll (trade first, then
// the staff namespaces that may have touched its records).
//
// Runs wherever the test-support API is reachable: remotely with TEST_SUPPORT_SECRET in the runner environment, and
// locally when the same variable is exported for `pnpm e2e` (the local app inherits it). Without it the smokes skip
// (NEEDS_TSUP): the full specs cover the same screens in the local database.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { TEST_PASSWORD, isolateClient } from "../auth/helpers";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { REMOTE, TSUP_AVAILABLE, authPost } from "../remote";

export { TSUP_AVAILABLE };
export const NEEDS_TSUP_SMOKE =
  "staging smoke: needs the test-support API (TEST_SUPPORT_SECRET in the runner environment); the full specs cover the screen in the local database";

/** Smokes run once per width that D1 needs: 1280 for every screen (375 as well for public pages). */
export function smokeWidths(...widths: number[]) {
  const name = test.info().project.name;
  test.skip(!widths.some((w) => name === `chromium-${w}`), `staging smoke runs at ${widths.join(" / ")} only`);
}

const fakeIp = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const origin = () => new URL(test.info().project.use.baseURL!).origin;

/**
 * A request with the remote 429 policy (every call of a remote run comes from the runner's IP, sharing the auth,
 * write and read budgets): wait for Retry-After and retry, at most three times; the caller asserts the final status.
 * Locally each context has its own client IP and a 429 is returned as is (a real finding there).
 */
export async function paced(send: () => Promise<APIResponse>): Promise<APIResponse> {
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    if (!REMOTE || res.status() !== 429 || attempt >= 3) return res;
    const waitSec = Math.min(Math.max(Number(res.headers()["retry-after"]) || 60, 1), 61);
    test.info().setTimeout(test.info().timeout + waitSec * 1000 + 5_000);
    await sleep(waitSec * 1000);
  }
}

/** A request context at the project's base URL and harness headers, with a client IP of its own. */
export async function newContext(): Promise<APIRequestContext> {
  const use = test.info().project.use;
  return request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: { ...(use.extraHTTPHeaders ?? {}), "x-forwarded-for": fakeIp(), origin: origin() },
  });
}

const tsupHeaders = () => ({ "x-test-support-secret": process.env.TEST_SUPPORT_SECRET ?? "" });

/** JSON of a response after asserting its status (the body is in the failure message). */
export async function ok<T = Record<string, unknown>>(res: APIResponse, status = 200): Promise<T> {
  const text = await res.text();
  expect(res.status(), text.slice(0, 500)).toBe(status);
  return (text ? JSON.parse(text) : {}) as T;
}

export interface TradeWorld {
  namespace: string;
  term: string;
  emails: { buyerOwner: string; buyerViewer: string; supplierOwner: string };
  buyer: { companyId: string; name: string; shipToAddressId: string };
  supplier: { companyId: string; name: string; productId: string; productPath: string };
  product: { name: string; categorySlug: string };
}

/** TSUP-03 `trade_world` in a namespace of its own: buyer company (owner, manager, viewer, ship-to), Verified supplier. */
export async function tradeWorld(tag: string): Promise<TradeWorld> {
  const namespace = `ns-smk-${tag.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 16)}-${randomUUID().slice(0, 8)}`;
  worldNamespaces.push(namespace);
  const ctx = await newContext();
  try {
    const fx = await ok<{
      users: { email: string }[];
      searchTerm: string;
      trade: { buyer: TradeWorld["buyer"]; supplier: TradeWorld["supplier"] };
      products: { name: string; category: { slug: string } }[];
    }>(
      await paced(() =>
        ctx.post("/api/test-support/fixtures", {
          headers: tsupHeaders(),
          data: { fixture: "trade_world", namespace, password: TEST_PASSWORD },
        }),
      ),
      201,
    );
    const email = (prefix: string) => fx.users.find((u) => u.email.startsWith(`${prefix}.`))!.email;
    return {
      namespace,
      term: fx.searchTerm,
      emails: { buyerOwner: email("trade-buyer-owner"), buyerViewer: email("trade-buyer-viewer"), supplierOwner: email("trade-supplier-owner") },
      buyer: fx.trade.buyer,
      supplier: fx.trade.supplier,
      product: { name: fx.products[0]!.name, categorySlug: fx.products[0]!.category.slug },
    };
  } finally {
    await ctx.dispose();
  }
}

/** Trade namespaces created by this worker (TSUP-04 in releaseSmokeFixtures). */
const worldNamespaces: string[] = [];

/**
 * afterAll: TSUP-04 resets the trade namespaces (orders, inquiries, RFQs, disputes … with them), then the staff
 * namespaces (releaseStaffFixtures). Best effort: a failed reset leaves only `[TEST]` rows in a reserved `ns-…`
 * namespace and must not fail the smoke.
 */
export async function releaseSmokeFixtures(): Promise<void> {
  if (TSUP_AVAILABLE && worldNamespaces.length > 0) {
    const ctx = await newContext();
    try {
      for (const namespace of worldNamespaces.splice(0).reverse()) {
        await paced(() => ctx.post("/api/test-support/fixtures/reset", { headers: tsupHeaders(), data: { namespace } })).catch(() => null);
      }
    } finally {
      await ctx.dispose();
    }
  }
  await releaseStaffFixtures();
}

/** A signed-in API session for a fixture account (the real sign-in endpoint). */
export async function apiAs(email: string): Promise<APIRequestContext> {
  const ctx = await newContext();
  const res = await paced(() => authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } }));
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** Signs a fixture account into the page through the real sign-in endpoint (its own client IP locally). */
export async function signInPage(page: Page, email: string): Promise<void> {
  await isolateClient(page);
  const res = await paced(() =>
    authPost(page.request, "/api/auth/sign-in/email", { headers: { origin: origin() }, data: { email, password: TEST_PASSWORD } }),
  );
  expect(res.status(), `sign-in for ${email}`).toBe(200);
}

const key = () => ({ "idempotency-key": randomUUID() });
const isoDay = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** INQ-01 by the buyer owner about the world's product. Returns the INQ- id. */
export async function inquiry(w: TradeWorld): Promise<string> {
  const api = await apiAs(w.emails.buyerOwner);
  try {
    const b = await ok<{ id: string }>(
      await paced(() =>
        api.post("/api/v1/buyer/inquiries", {
          headers: key(),
          data: {
            supplierId: w.supplier.companyId,
            productId: w.supplier.productId,
            message: `Please quote 2,000 ${w.term} jute totes for Hamburg (fictional staging smoke).`,
          },
        }),
      ),
      201,
    );
    return b.id;
  } finally {
    await api.dispose();
  }
}

/** RFQ-01 (+ RFQ-03 when `publish`): an RFQ in the world product's category (the world supplier matches it). */
export async function rfq(w: TradeWorld, opts: { publish: boolean }): Promise<{ id: string; title: string }> {
  const api = await apiAs(w.emails.buyerOwner);
  try {
    const cat = await ok<{ id: string }>(await paced(() => api.get(`/api/v1/categories/${w.product.categorySlug}`)));
    const created = await ok<{ id: string; title: string }>(
      await paced(() =>
        api.post("/api/v1/buyer/rfqs", {
          headers: key(),
          data: {
            title: `Jute tote bags ${w.term} (fictional)`,
            categoryId: cat.id,
            description: "<p>Natural jute tote bags, 40 x 35 cm (fictional staging smoke).</p>",
            quantity: 2000,
            unit: "pcs",
            targetUnitPrice: { amountMinor: 150, currency: "USD" },
            destinationCountry: "DE",
            destinationPort: "Hamburg",
            incoterm: "FOB",
            deadline: `${isoDay(20)}T12:00:00.000Z`,
          },
        }),
      ),
      201,
    );
    if (opts.publish) await ok(await paced(() => api.post(`/api/v1/buyer/rfqs/${created.id}/publish`, { headers: key(), data: {} })));
    return created;
  } finally {
    await api.dispose();
  }
}

/** How far tradeOrder drives an order (each stage through the real API, like e2e/buyer/m4-order-fixtures.ts). */
export type TradeStage = "pending_supplier_acceptance" | "accepted" | "processing" | "in_transit";

/**
 * An order of the world for 600 of its product, driven to `stage` through the real M4 API (ORD-01/02/03 as the buyer;
 * SORD-03 accept (which creates the `awaiting` payment tracking row, BR-PAY-01), SORD-06/09, SSHP-02/05 as the
 * supplier). Returns the ORD- id and, from In Transit, the SHP- id.
 */
export async function tradeOrder(w: TradeWorld, stage: TradeStage): Promise<{ orderId: string; shipmentId: string | null }> {
  const buyer = await apiAs(w.emails.buyerOwner);
  let orderId: string;
  try {
    const created = await ok<{ order: { id: string; version: number } }>(
      await paced(() =>
        buyer.post("/api/v1/buyer/orders", {
          headers: key(),
          data: { supplierId: w.supplier.companyId, lines: [{ productId: w.supplier.productId, quantity: 600 }] },
        }),
      ),
      201,
    );
    orderId = created.order.id;
    const patched = await ok<{ version: number }>(
      await paced(() =>
        buyer.patch(`/api/v1/buyer/orders/${orderId}`, {
          headers: key(),
          data: { version: created.order.version, shipToAddressId: w.buyer.shipToAddressId, incoterm: "FOB", paymentTerms: "tt" },
        }),
      ),
    );
    await ok(await paced(() => buyer.post(`/api/v1/buyer/orders/${orderId}/submit`, { headers: key(), data: { version: patched.version } })));
  } finally {
    await buyer.dispose();
  }
  if (stage === "pending_supplier_acceptance") return { orderId, shipmentId: null };
  const sup = await apiAs(w.emails.supplierOwner);
  try {
    const steps = { accepted: ["accept"], processing: ["accept", "start-processing"], in_transit: ["accept", "start-processing", "mark-ready"] }[stage];
    for (const step of steps) {
      await ok(await paced(() => sup.post(`/api/v1/supplier/orders/${orderId}/${step}`, { headers: key(), data: {} })));
    }
    if (stage !== "in_transit") return { orderId, shipmentId: null };
    const shp = await ok<{ id: string }>(
      await paced(() =>
        sup.post(`/api/v1/supplier/orders/${orderId}/shipments`, {
          headers: key(),
          data: {
            method: "sea_fcl",
            carrier: "Maersk",
            pickupDate: isoDay(0),
            origin: "Chattogram, BD",
            destination: "Hamburg, DE",
            trackingNumber: `MAEU${Date.now().toString().slice(-8)}`,
            eta: isoDay(20),
          },
        }),
      ),
      201,
    );
    for (const [status, location] of [
      ["picked_up", "Factory, Narsingdi (fictional)"],
      ["departed", "Chattogram port"],
      ["in_transit", "Transshipment, Colombo"],
    ] as const) {
      await ok(
        await paced(() =>
          sup.post(`/api/v1/supplier/shipments/${shp.id}/events`, {
            headers: key(),
            data: { status, location, occurredAt: new Date().toISOString() },
          }),
        ),
        201,
      );
    }
    return { orderId, shipmentId: shp.id };
  } finally {
    await sup.dispose();
  }
}

/** An In Transit order of the world with its shipment. */
export async function inTransitOrder(w: TradeWorld): Promise<{ orderId: string; shipmentId: string }> {
  const o = await tradeOrder(w, "in_transit");
  return { orderId: o.orderId, shipmentId: o.shipmentId! };
}

/** DSP-01: the buyer owner opens a dispute on an In Transit order (BR-DSP-04 window). Returns the DSP- id. */
export async function buyerDispute(w: TradeWorld, orderId: string): Promise<string> {
  const api = await apiAs(w.emails.buyerOwner);
  try {
    const d = await ok<{ id: string }>(
      await paced(() =>
        api.post(`/api/v1/buyer/orders/${orderId}/disputes`, {
          headers: key(),
          data: { category: "short_shipment", description: "Two cartons of 200 bags each were missing on arrival (fictional staging smoke)." },
        }),
      ),
      201,
    );
    return d.id;
  } finally {
    await api.dispose();
  }
}

/**
 * Opens `path` and checks the screen rendered for its role: the response is not a 5xx, the h1 has `heading`, no
 * error / permission-denied / not-found state is shown, nothing scrolls sideways and axe finds no WCAG 2.1 A/AA issue.
 */
export async function expectScreen(page: Page, path: string, heading: string | RegExp): Promise<void> {
  const res = await page.goto(path);
  expect(res?.status() ?? 0, `${path} status`).toBeLessThan(500);
  await expect(page.locator("html[data-search-ready]"), `${path} hydrated`).toHaveCount(1);
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1, name: heading }).first(), `${path} heading`).toBeVisible({ timeout: 20_000 });
  const errorStates = page.locator(
    '[data-testid="load-error"], [data-testid="permission-denied"], [data-testid="page-permission-denied"], [data-testid="server-error"], [data-testid="not-found"], [data-testid$="-not-found"]',
  );
  await expect(errorStates, `${path}: no error / denied / not-found state`).toHaveCount(0);
  // ErrorState / PermissionDenied defaults (packages/ui states.tsx) and the retry action every load error offers.
  await expect(page.getByRole("heading", { name: /something went wrong|you don.t have access|we couldn.t find/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try Again" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}
