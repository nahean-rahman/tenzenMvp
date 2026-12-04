// Shared helpers for the M5 journeys (T5-26): e2e/journeys/m5-j1-buyer.spec.ts, m5-j3-supplier.spec.ts and
// m5-j4-admin.spec.ts (docs/reviews/M5/scope.md §10). Every trade fixture is new and fictional (16-letter token in the
// company names, so a search for the token returns only the test's own rows); the order is driven to In Transit through
// the REAL M4 API (ORD-01…03, SORD-03/06/09, SSHP-02/05) by ../buyer/m4-order-fixtures.ts, then every M5 step goes
// through the real UI or the real API. Seed rows are only read.
//
// The controllable clock. Clearance eligibility is a read-time predicate on the server clock (CTO D2:
// `clearance_eligible_at <= now`), and the jobs (CRON-07, CRON-08) take a `now` only with APP_ENV test/development
// (server/http/cron.ts). "+N days" is therefore done the way the M5 cron specs do it: the journey's OWN rows are moved
// N days into the past (the confirmation and the eligibility instant together, the dispute's or the ticket's
// resolution), and the jobs run at a `now` just before and just after the due instant. Both job instants are in the
// past (the journeys move their dispute / ticket 30 days back, further than any other spec backdates its rows), so
// no other test's rows become due; the job steps run in one project (ONCE) so two widths never close each other's.
import { randomInt, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { buyerCompany, placeOrder, supplierWithProduct } from "../buyer/m4-order-fixtures";
import { apiSession, baseOrigin, signInOn, token } from "./m3-helpers";

export { db, token };

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
/** The QA widths (375 / 768 / 1280). */
export const QA_WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];
/** Jobs move shared database state: the job steps run in one project only. */
export const ONCE = "chromium-1280";
export const isOnce = () => test.info().project.name === ONCE;

export function qaWidthsOnly() {
  test.skip(!QA_WIDTHS.includes(test.info().project.name), "M5 journeys run at 375, 768 and 1280");
}

// ---- world ---------------------------------------------------------------------------------------------------------

/**
 * A buyer company (owner, manager, viewer, a ship-to address) and a Verified supplier with one approved product and a
 * payout bank account ending 4417, both named after a new token.
 */
export async function tradeWorld(tag: string) {
  const tok = token();
  const b = await buyerCompany(`${tag}-${tok.slice(0, 6)}`);
  const s = await supplierWithProduct(`${tag}-${tok.slice(6, 12)}`);
  const buyerName = `Hamburg ${tok} Home GmbH (fictional)`;
  const supplierName = `Rupsha ${tok} Jute Mills Ltd (fictional)`;
  await db.buyerCompany.update({ where: { id: b.companyId }, data: { name: buyerName } });
  await db.supplierCompany.update({
    where: { id: s.companyId },
    data: { legalName: supplierName, brandName: supplierName },
  });
  await db.supplierBankAccount.create({
    data: {
      supplierId: s.companyId,
      bankName: "Fictional Bank",
      accountNameEnc: Buffer.from("x"),
      accountNumberEnc: Buffer.from("y"),
      last4: "4417",
      isPrimary: true,
    },
  });
  return { tok, b, s, buyerName, supplierName };
}
export type TradeWorld = Awaited<ReturnType<typeof tradeWorld>>;

/** An order of the world driven to In Transit through the real M4 API. */
export async function inTransitOrder(w: TradeWorld, quantity = 600) {
  const { orderId, shipmentId } = await placeOrder(w.b, w.s, "in_transit", { quantity });
  return { orderId, shipmentId: shipmentId! };
}

/** ORD-08 by the buyer owner through the real API (condition good). */
export async function confirmDeliveryApi(w: TradeWorld, orderId: string) {
  const api = await apiSession(w.b.owner.email);
  try {
    const r = await api.post(`/api/v1/buyer/orders/${orderId}/confirm-delivery`, {
      headers: { "idempotency-key": randomUUID() },
      data: { condition: "good" },
    });
    expect(r.status(), await r.text()).toBe(200);
  } finally {
    await api.dispose();
  }
}

// ---- the clock -----------------------------------------------------------------------------------------------------

/**
 * "+`days`" for clearance: moves this order's delivery, confirmation and its payment's eligibility instant `days`
 * (plus `extraMs`) into the past, keeping `clearance_eligible_at = confirmed + 72 h` (BR-PAY-03).
 */
export async function clearanceClock(orderPublicId: string, days: number, extraMs = 60_000) {
  const o = await db.order.findUniqueOrThrow({
    where: { publicId: orderPublicId },
    select: { id: true, deliveredAt: true, deliveryConfirmedAt: true },
  });
  const shift = days * DAY + extraMs;
  const back = (d: Date | null) => (d ? new Date(d.getTime() - shift) : d);
  await db.order.update({
    where: { id: o.id },
    data: {
      deliveredAt: back(o.deliveredAt),
      deliveryConfirmedAt: back(o.deliveryConfirmedAt),
    },
  });
  const p = await db.payment.findFirstOrThrow({ where: { orderId: o.id } });
  await db.payment.update({
    where: { id: p.id },
    data: { clearanceEligibleAt: back(p.clearanceEligibleAt) },
  });
}

const cronAuth = () => ({
  authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}`,
});

/** Runs a cron route at `at` (test clock); returns its JSON body. */
export async function runJob(page: Page, job: string, at: Date) {
  const r = await page.request.get(`/api/cron/${job}?now=${encodeURIComponent(at.toISOString())}`, {
    headers: cronAuth(),
  });
  expect(r.status(), await r.text()).toBe(200);
  return (await r.json()) as { job: string; affectedIds?: string[] };
}

// ---- actors --------------------------------------------------------------------------------------------------------

/** A page in its own browser context at the project's viewport. */
export async function actorPage(browser: Browser) {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    extraHTTPHeaders: use.extraHTTPHeaders ?? {},
  });
  return ctx.newPage();
}

/** A fictional (non-staff) account signed in on a page of its own. */
export async function userOn(browser: Browser, email: string) {
  const page = await actorPage(browser);
  await signInOn(page, email);
  return page;
}

/** A 2FA-verified staff member with a unique display name on a page of its own. */
export async function staffOn(browser: Browser, roles: StaffRole[], label: string) {
  const page = await actorPage(browser);
  await isolateClient(page);
  const u = await enrolledStaffSession(page, roles, `j5-${roles.join("-")}`);
  const name = `${label} ${randomUUID().slice(0, 6)} (fictional)`;
  await db.user.update({ where: { id: u.id }, data: { name } });
  return { page, user: { id: u.id, email: u.email, name } };
}

/** Same-origin write from the page's session: status, error reason and parsed body. */
export async function write(
  page: Page,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  data: unknown = {},
) {
  const res = await page.request.fetch(path, {
    method,
    headers: { origin: baseOrigin(), "idempotency-key": randomUUID() },
    data,
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const err = body?.error as { code?: string; details?: Record<string, string> } | undefined;
  return {
    status: res.status(),
    reason: err?.details?.reason ?? null,
    details: err?.details,
    body,
  };
}

// ---- pages ---------------------------------------------------------------------------------------------------------

/** Hydrated and no loading skeleton left. */
export async function settledPage(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
}

export async function visit(page: Page, path: string) {
  await page.goto(path);
  await settledPage(page);
}

/**
 * No sideways scroll and no WCAG 2.1 A/AA violation (every rule, as ../design-system/helpers.ts). Soft assertions: a
 * violation fails the journey but the journey goes on, so one layout or a11y defect does not hide the cross-role
 * checks behind it (the finance-fixtures.ts precedent).
 */
export async function checkPage(page: Page, where = new URL(page.url()).pathname) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect.soft(overflow, `horizontal overflow on ${where}`).toBeLessThanOrEqual(0);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  await expect(page).toHaveTitle(/\S/);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect
    .soft(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
      `axe on ${where}`,
    )
    .toEqual([]);
}

/** DataTable renders a table or a card list by width: the visible match. */
export const shown = (l: ReturnType<Page["getByTestId"]>) => l.filter({ visible: true }).first();

/** The toast live region. */
export const toast = (page: Page, text: string | RegExp) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text).first();

/**
 * Opens the workspace notification centre, finds the row whose title is `title` and opens it (the row's link);
 * waits until the browser is on `lands` (a path).
 */
export async function openNotice(page: Page, centre: string, title: string, lands: string) {
  await page.goto(centre);
  await expect(page.getByTestId("notification-centre")).toBeVisible();
  await expect(page.getByTestId("notifications-loading")).toHaveCount(0, { timeout: 15_000 });
  const row = page.getByTestId("notification-row").filter({ hasText: title }).first();
  await expect(row, `notice "${title}" in ${centre}`).toBeVisible();
  await expect(row).toHaveAttribute("data-unread", "true");
  await row.getByRole("button").first().click();
  await page.waitForURL((u) => `${u.pathname}${u.search}` === lands || u.pathname === lands, {
    timeout: 20_000,
  });
}

// ---- database reads ------------------------------------------------------------------------------------------------

/** Audit actions of one entity, oldest first. */
export const auditOf = async (entityId: string) =>
  (
    await db.auditLog.findMany({
      where: { entityId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { action: true },
    })
  ).map((a) => a.action);

/** The order, its payment row and its `order_events` (`kind[:toStatus]`). */
export async function orderState(publicId: string) {
  const o = await db.order.findUniqueOrThrow({
    where: { publicId },
    select: {
      id: true,
      status: true,
      hasOpenDispute: true,
      deliveryConfirmedAt: true,
      payments: true,
    },
  });
  const events = (
    await db.orderEvent.findMany({
      where: { orderId: o.id },
      orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
      select: { kind: true, toStatus: true },
    })
  ).map((e) => `${e.kind}${e.toStatus ? `:${e.toStatus}` : ""}`);
  return { ...o, payment: o.payments[0]!, events };
}

/** Notifications of one type for a user whose title, body, link or data mention `needle`. */
export async function notices(userId: string, type: string, needle: string) {
  const rows = await db.notification.findMany({
    where: { userId, type },
    select: { title: true, body: true, link: true, data: true },
  });
  return rows.filter((n) =>
    [n.title, n.body ?? "", n.link ?? "", JSON.stringify(n.data ?? {})].some((s) =>
      s.includes(needle),
    ),
  );
}

/** Random suffix for references. */
export const ref = (prefix: string) => `${prefix}-${randomInt(100_000, 999_999)}`;
