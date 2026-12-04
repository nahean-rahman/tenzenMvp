// Shared helpers for the M5 journeys (T5-26): e2e/journeys/m5-j1-buyer.spec.ts, m5-j3-supplier.spec.ts and
// m5-j4-admin.spec.ts (docs/reviews/M5/scope.md §10). Every trade fixture is new and fictional (16-letter token in the
// company names, so a search for the token returns only the test's own rows); the order is driven to In Transit through
// the REAL M4 API (ORD-01…03, SORD-03/06/09, SSHP-02/05) by ../buyer/m4-order-fixtures.ts, then every M5 step goes
// through the real UI or the real API. Seed rows are only read.
//
// Fixtures and time (T6-16, ./trade.ts): with TEST_SUPPORT_SECRET in the runner environment (remote, or a local run that
// exports it) the world comes from the test-support API (TSUP-03 trade_world) and "+N days" ages the journey's OWN
// namespaced rows (TSUP-07) before the real cron routes run at real time (ADR-012); otherwise (local `pnpm e2e`) the
// world is written to the run's database and the rows are backdated, the jobs running at a `now` test clock just before
// and just after the due instant (APP_ENV=test only). Every assertion reads the product API (AORD-02, PAY-09, AUD-01,
// NTF-01, STL-01/03, ADSP-02, TKT-04) in both modes. The job steps run in one project (ONCE) so two widths never close
// each other's records.
import { randomInt, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { harnessHeadersFirstPartyOnly } from "../remote";
import { baseOrigin, signInOn, token } from "./m3-helpers";
import {
  DAY,
  HOUR,
  VIA_TSUP,
  adminOrder,
  adminPayment,
  age,
  apiAs,
  auditActions,
  cron,
  getJson,
  notices,
  orderFor,
  tradeWorld,
  type World,
} from "./trade";

export { DAY, HOUR, VIA_TSUP, notices, token, tradeWorld };
export type TradeWorld = World;

/** The QA widths (375 / 768 / 1280). */
export const QA_WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];
/** Jobs move shared database state: the job steps run in one project only. */
export const ONCE = "chromium-1280";
export const isOnce = () => test.info().project.name === ONCE;

export function qaWidthsOnly() {
  test.skip(!QA_WIDTHS.includes(test.info().project.name), "M5 journeys run at 375, 768 and 1280");
}

// ---- world ---------------------------------------------------------------------------------------------------------

/** An order of the world driven to In Transit through the real M4 API. */
export async function inTransitOrder(w: World, quantity = 600) {
  const { orderId, shipmentId } = await orderFor(w, "in_transit", { quantity });
  return { orderId, shipmentId: shipmentId! };
}

/** ORD-08 by the buyer owner through the real API (condition good). */
export async function confirmDeliveryApi(w: World, orderId: string) {
  const api = await apiAs(w.b.owner.email);
  const r = await api.post(`/api/v1/buyer/orders/${orderId}/confirm-delivery`, {
    headers: { "idempotency-key": randomUUID() },
    data: { condition: "good" },
  });
  expect(r.status(), await r.text()).toBe(200);
}

// ---- the clock -----------------------------------------------------------------------------------------------------

/**
 * "+`days`" for clearance: moves this order's delivery, confirmation and its payment's eligibility instant `days`
 * (plus a little) into the past, keeping `clearance_eligible_at = confirmed + 72 h` (BR-PAY-03). TSUP mode: TSUP-07 on
 * the order and its payment (whole hours: `days` × 24 + 1); DB mode: the rows, `days` + `extraMs`.
 */
export async function clearanceClock(w: World, orderPublicId: string, days: number, extraMs = 60_000) {
  if (VIA_TSUP) {
    const hours = days * 24 + Math.max(1, Math.ceil(extraMs / HOUR));
    await age(w, "orders", orderPublicId, hours);
    await age(w, "payments", orderPublicId, hours);
    return;
  }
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

/** Runs a cron route: at `at` (test clock) in DB mode, at real time in TSUP mode; returns its JSON body. */
export async function runJob(page: Page, job: string, at: Date) {
  return cron(page.request, job, VIA_TSUP ? undefined : at);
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
  // Remote: harness headers stay first-party (remote.ts; uploads go straight to the Blob API).
  await harnessHeadersFirstPartyOnly(ctx);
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
  if (VIA_TSUP) {
    // TSUP-03 names its staff `<Role> <namespace> (fictional)`, unique per call: read it from ME-01.
    const me = await getJson<{ user: { name: string } }>(page.request, "/api/v1/me");
    return { page, user: { id: u.id, email: u.email, name: me.user.name } };
  }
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

// ---- reads through the product API ---------------------------------------------------------------------------------

/** Audit actions of one entity (AUD-01 by entity type and public id or UUID), oldest first. */
export const auditOf = (reader: APIRequestContext, entityType: string, entityId: string) =>
  auditActions(reader, entityType, entityId);

/**
 * The order (AORD-02), its payment (PAY-09) and its timeline (`kind[:toStatus]`, oldest first), read by a Super Admin
 * (amounts unmasked).
 */
export async function orderState(reader: APIRequestContext, publicId: string) {
  const o = await adminOrder(reader, publicId);
  expect(o.payment, `${publicId} has a payment record`).toBeTruthy();
  const p = await adminPayment(reader, o.payment!.id);
  const at = (s: string | null | undefined) => (s ? new Date(s) : null);
  return {
    id: o.id,
    status: o.status,
    hasOpenDispute: o.hasOpenDispute,
    deliveryConfirmedAt: at(o.delivery.confirmedAt),
    events: o.events,
    payment: {
      id: p.id,
      status: p.status,
      holdSource: p.hold?.source ?? null,
      clearanceEligibleAt: at(o.payment!.clearanceEligibleAt),
      clearedById: p.clearedBy?.id ?? null,
      amountMinor: BigInt(p.amount!.amountMinor),
    },
  };
}

/** Random suffix for references. */
export const ref = (prefix: string) => `${prefix}-${randomInt(100_000, 999_999)}`;
