// Fixtures for the M5 finance QA package A (T5-20: WF-028, WF-053, WF-054, WF-071, WF-099…WF-103). Every test builds
// its own fictional world in the run's throwaway database: a buyer company (owner, manager, viewer) and a supplier
// company (owner, manager, finance, sales, logistics, viewer, a payout bank account ending 4417), both named after a
// 16-letter token no seed row contains, so a search for the token returns only the test's own rows and the five
// viewport projects never share or race on records. Orders and payment tracking rows are written straight into the
// database in the state earlier milestones leave them (delivery confirmation sets `clearance_eligible_at`), like
// tests/api/_finance.ts; every finance ACTION under test then goes through the real UI or the real API. Remote runs
// skip the specs that use these fixtures (NEEDS_STAFF_FIXTURE from ../remote.ts).
import { randomInt, randomUUID } from "node:crypto";
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import type { OrderStatus, PaymentStatus, StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import AxeBuilder from "@axe-core/playwright";
import { authPost } from "../remote";

export { db };

export const DAY = 86_400_000;

/** 16 random lower-case letters: a word no seed row contains. */
export const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

export type SupplierRole = "owner" | "manager" | "finance" | "sales" | "logistics" | "viewer";
export type BuyerRole = "owner" | "manager" | "viewer";
export interface Account {
  id: string;
  email: string;
}

export interface FinWorld {
  tok: string;
  buyer: { id: string; publicId: string; name: string; members: Record<BuyerRole, Account> };
  supplier: { id: string; publicId: string; name: string; members: Record<SupplierRole, Account> };
}

async function supplierCompany(name: string, bank: boolean) {
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: name,
      slug: `fin-${randomUUID().slice(0, 12)}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Dhaka",
      district: "Gazipur",
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
  });
  await db.verificationCase.create({
    data: {
      id: randomUUID(),
      supplierId: company.id,
      levelRequested: "verified",
      status: "approved",
    },
  });
  if (bank)
    await db.supplierBankAccount.create({
      data: {
        supplierId: company.id,
        bankName: "Fictional Bank",
        accountNameEnc: Buffer.from("x"),
        accountNumberEnc: Buffer.from("y"),
        last4: "4417",
        isPrimary: true,
      },
    });
  return company;
}

/**
 * A fictional buyer company and supplier company named after a new token, with one account per role. `bank: false`
 * leaves the supplier without a payout account.
 */
export async function finWorld(o: { bank?: boolean; tok?: string } = {}): Promise<FinWorld> {
  const tok = o.tok ?? token();
  const buyerName = `Hamburg ${tok} Home GmbH (fictional)`;
  const bc = await db.buyerCompany.create({
    data: {
      id: randomUUID(),
      name: buyerName,
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
    },
  });
  const bMembers = {} as Record<BuyerRole, Account>;
  for (const role of ["owner", "manager", "viewer"] as const) {
    const u = await createUser({ tag: `fin-b-${role}`, name: `Lena Fischer ${role} (fictional)` });
    await db.membership.create({
      data: { id: randomUUID(), userId: u.id, companyKind: "buyer", buyerCompanyId: bc.id, role },
    });
    bMembers[role] = { id: u.id, email: u.email };
  }
  const supplierName = `Rupsha ${tok} Jute Mills Ltd (fictional)`;
  const sc = await supplierCompany(supplierName, o.bank ?? true);
  const sMembers = {} as Record<SupplierRole, Account>;
  for (const role of ["owner", "manager", "finance", "sales", "logistics", "viewer"] as const) {
    const u = await createUser({ tag: `fin-s-${role}`, name: `Rahim Uddin ${role} (fictional)` });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        companyKind: "supplier",
        supplierCompanyId: sc.id,
        role,
      },
    });
    sMembers[role] = { id: u.id, email: u.email };
  }
  return {
    tok,
    buyer: { id: bc.id, publicId: bc.publicId, name: buyerName, members: bMembers },
    supplier: { id: sc.id, publicId: sc.publicId, name: supplierName, members: sMembers },
  };
}

const AFTER_DELIVERY: OrderStatus[] = ["delivered", "payment_cleared", "completed"];

export interface OrderOver {
  totalMinor?: bigint;
  currency?: string;
  hasOpenDispute?: boolean;
  /** Delivered: when the auto-confirmation is due (default in 7 days). */
  autoConfirmDueAt?: Date;
  /** Delivered: confirmed (default true for orders past delivery). */
  confirmed?: boolean;
}

/** An order of the world's buyer and supplier in `status` (one line; default USD 10,500.00). */
export async function finOrder(w: FinWorld, status: OrderStatus, o: OrderOver = {}) {
  const total = o.totalMinor ?? 1_050_000n;
  const after = AFTER_DELIVERY.includes(status);
  const confirmed = after && (o.confirmed ?? true);
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: w.buyer.id,
      supplierId: w.supplier.id,
      createdById: w.buyer.members.owner.id,
      placedByUserId: w.buyer.members.owner.id,
      status,
      subtotalMinor: total,
      shippingCostMinor: 0n,
      totalMinor: total,
      currency: o.currency ?? "USD",
      fxRateToUsd: "1",
      incoterm: "FOB",
      paymentTerms: "T/T 30/70",
      hasOpenDispute: o.hasOpenDispute ?? false,
      submittedAt: new Date(Date.now() - 20 * DAY),
      acceptedAt: status === "draft" ? null : new Date(Date.now() - 15 * DAY),
      deliveredAt: after ? new Date(Date.now() - 5 * DAY) : null,
      autoConfirmDueAt:
        after && !confirmed ? (o.autoConfirmDueAt ?? new Date(Date.now() + 7 * DAY)) : null,
      deliveryConfirmedAt: confirmed ? new Date(Date.now() - 4 * DAY) : null,
      items: {
        create: {
          position: 0,
          name: `Jute shopping bags ${w.tok} (fictional)`,
          quantity: 1,
          unit: "lot",
          unitPriceMinor: total,
          lineTotalMinor: total,
        },
      },
    },
  });
}

export interface PaymentOver {
  amount?: bigint;
  currency?: string;
  /** `clearance_eligible_at` (default: yesterday). */
  eligibleAt?: Date | null;
  receivedAt?: Date | null;
  reference?: string | null;
  hold?: { source: "finance" | "dispute"; from: "received" | "pending_clearance"; reason?: string };
}

/** A payment tracking row (D-24: no money moves) for the order, default USD 10,500.00. */
export async function finPayment(orderId: string, status: PaymentStatus, o: PaymentOver = {}) {
  const amount = o.amount ?? 1_050_000n;
  return db.payment.create({
    data: {
      id: randomUUID(),
      orderId,
      amountMinor: amount,
      receivedAmountMinor: o.receivedAt ? amount : 0n,
      currency: o.currency ?? "USD",
      status,
      clearanceEligibleAt: o.eligibleAt === undefined ? new Date(Date.now() - DAY) : o.eligibleAt,
      receivedAt: o.receivedAt ?? null,
      receivedReference: o.reference ?? null,
      clearedAt: status === "cleared" || status === "settled" ? new Date(Date.now() - DAY) : null,
      ...(o.hold
        ? {
            onHoldFromStatus: o.hold.from,
            holdSource: o.hold.source,
            holdReason:
              o.hold.source === "finance"
                ? (o.hold.reason ?? "Bank reference mismatch (fictional)")
                : null,
            heldAt: new Date(),
          }
        : {}),
    },
  });
}

/** Delivered + confirmed order with a Pending Clearance payment eligible since yesterday. */
export async function eligible(w: FinWorld, o: { amount?: bigint; eligibleAt?: Date } = {}) {
  const order = await finOrder(w, "delivered", { totalMinor: o.amount });
  const payment = await finPayment(order.id, "pending_clearance", {
    amount: o.amount,
    eligibleAt: o.eligibleAt,
  });
  return { order, payment };
}

/** Completed order with a Cleared payment that is in no settlement yet. */
export async function cleared(w: FinWorld, o: { amount?: bigint } = {}) {
  // FF_COMPLETE_ON_SETTLEMENT on (B-12 approved D-31, BR-ORD-20): a cleared, not yet settled payment's order stays
  // Payment Cleared; it becomes Completed when its settlement is marked Paid.
  const order = await finOrder(w, "payment_cleared", { totalMinor: o.amount });
  const payment = await finPayment(order.id, "cleared", {
    amount: o.amount,
    receivedAt: new Date(Date.now() - 6 * DAY),
    reference: `SWIFT-${w.tok.slice(0, 6).toUpperCase()}`,
  });
  return { order, payment };
}

/**
 * A settlement row for cleared payments as STL-02 leaves it (Scheduled, USD, no approvals), with its items; the
 * payments stay Cleared. Used where the settlement is context, not the action under test.
 */
export async function finSettlement(
  w: FinWorld,
  payments: { id: string; orderId: string; amountMinor: bigint }[],
  o: {
    status?: "scheduled" | "processing" | "paid" | "failed";
    reference?: string;
    failedReason?: string;
  } = {},
) {
  const gross = payments.reduce((s, p) => s + p.amountMinor, 0n);
  const status = o.status ?? "scheduled";
  const today = new Date(new Date().toISOString().slice(0, 10));
  const s = await db.settlement.create({
    data: {
      supplierId: w.supplier.id,
      periodStart: new Date(today.getTime() - 7 * DAY),
      periodEnd: today,
      grossMinor: gross,
      netMinor: gross,
      netUsdMinor: gross,
      currency: "USD",
      bankLast4: "4417",
      status,
      requiresSecondApproval: gross > 5_000_000n,
      firstApprovedAt: status === "scheduled" ? null : new Date(Date.now() - 2 * DAY),
      payoutReference:
        status === "paid" ? (o.reference ?? `BEFTN-${w.tok.slice(0, 8).toUpperCase()}`) : null,
      paidAt: status === "paid" ? new Date(Date.now() - DAY) : null,
      failedReason:
        status === "failed" ? (o.failedReason ?? "Beneficiary account closed (fictional)") : null,
      failedAt: status === "failed" ? new Date(Date.now() - DAY) : null,
      items: {
        create: payments.map((p) => ({
          orderId: p.orderId,
          paymentId: p.id,
          grossMinor: p.amountMinor,
          netMinor: p.amountMinor,
        })),
      },
    },
  });
  if (status === "paid")
    await db.payment.updateMany({
      where: { id: { in: payments.map((p) => p.id) } },
      data: { status: "settled" },
    });
  return s;
}

/** A ready `invoice_document` file record (as UPL-02 leaves it) for DB-only invoices whose file is never fetched. */
export async function invoiceFileRecord(ownerId: string) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/invoice_document/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 4096,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `PI-${id.slice(0, 6)}.pdf`,
      purpose: "invoice_document",
      status: "ready",
      ownerId,
    },
  });
}

/** An invoice record for the order (as INV-04 leaves it). */
export async function finInvoice(
  orderId: string,
  o: {
    type?: "proforma" | "commercial";
    number?: string;
    amount?: bigint;
    fileOwnerId?: string;
    issuedAt?: Date;
  } = {},
) {
  const file = o.fileOwnerId ? await invoiceFileRecord(o.fileOwnerId) : null;
  return db.invoice.create({
    data: {
      orderId,
      type: o.type ?? "commercial",
      number: o.number ?? `CI-${randomInt(100_000, 999_999)}`,
      amountMinor: o.amount ?? 1_050_000n,
      currency: "USD",
      fileObjectId: file?.id ?? null,
      issuedAt: o.issuedAt ?? new Date(Date.now() - 2 * DAY),
    },
  });
}

// ---- sessions -----------------------------------------------------------------------------------------------------

/** A 2FA-verified staff session in the page (own client IP). Returns the staff user. */
export async function staffPage(page: Page, roles: StaffRole[], tag = roles.join("-")) {
  await isolateClient(page);
  return enrolledStaffSession(page, roles, `fin-${tag}`);
}

/** Signs a fictional (non-staff) account in on this page from its own client IP. */
export async function userPage(page: Page, email: string) {
  await isolateClient(page);
  const res = await authPost(page.request, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
}

/** A second browser context at the project's viewport. */
export async function newPage(browser: Browser) {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    extraHTTPHeaders: use.extraHTTPHeaders ?? {},
  });
  return ctx.newPage();
}

/** Same-origin API call from the page's session (writes carry Origin and a fresh Idempotency-Key). */
export async function api(
  page: Page,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  data?: unknown,
): Promise<{ status: number; reason: string | null; body: Record<string, unknown> | null }> {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const write = method !== "GET";
  const res = await page.request.fetch(path, {
    method,
    headers: write ? { origin, "idempotency-key": randomUUID() } : {},
    maxRedirects: 0,
    ...(write ? { data: data ?? {} } : {}),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const reason =
    ((body?.error as { details?: { reason?: string } } | undefined)?.details?.reason as
      string | undefined) ?? null;
  return { status: res.status(), reason, body };
}

/** An API session for a fictional account outside any page (own client IP). */
export async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL ?? "http://localhost:3100").origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

// ---- page helpers -------------------------------------------------------------------------------------------------

/** Hydration marker set by the shell (client handlers attached). */
export async function ready(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
}

/** Waits until every loading skeleton of the page is gone. */
export async function loaded(page: Page) {
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 20_000 });
}

export async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

/**
 * No horizontal overflow and no WCAG 2.1 A/AA axe violation (every rule, as design-system/helpers.ts
 * expectNoAxeViolations). Soft assertions: a violation fails the test but the journey goes on, so one layout or a11y
 * defect does not hide the functional checks behind it.
 */
export async function checkPage(page: Page, where = "") {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect.soft(overflow, `horizontal overflow ${where}`).toBeLessThanOrEqual(0);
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
      `axe ${where}`,
    )
    .toEqual([]);
}

/** DataTable shows a table or a card list depending on its own width; the visible match. */
export const shown = (l: ReturnType<Page["getByTestId"]>) => l.filter({ visible: true }).first();

/** Holds the first matching API response until `release()`, then answers it with a 500 (spec 10 loading → error). */
export async function holdThenFail(page: Page, url: RegExp, requestId: string) {
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  let fail = true;
  await page.route(url, async (route) => {
    if (fail && route.request().method() === "GET") {
      fail = false;
      await held;
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId } }),
      });
    }
    return route.fallback();
  });
  return () => release();
}

/** Audit rows for an entity (BR-GEN-06: every state change writes one). */
export const auditActions = async (where: { entityId?: string; entityPublicId?: string }) =>
  (await db.auditLog.findMany({ where, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map(
    (a) => a.action,
  );

/** Picks an option of a design-system Select (Radix) by its trigger's accessible name. */
export async function pickOption(page: Page, trigger: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: trigger }).click();
  await page.getByRole("option", { name: option, exact: typeof option === "string" }).click();
}

// ---- invoices with a real uploaded PDF (UPL-01 → local PUT → UPL-02 → INV-04) ---------------------------------------

/** A small valid PDF (same bytes as the supplier specs' fixture). */
export const PDF_BYTES = Buffer.from(
  "%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
);

/**
 * Records an invoice through the real API as the signed-in Finance user of `page`: uploads `fileName` as an
 * `invoice_document` and calls INV-04. Returns the invoice public id.
 */
export async function apiRecordInvoice(
  page: Page,
  o: {
    orderId: string;
    number: string;
    amountMinor: number;
    type?: "proforma" | "commercial";
    fileName?: string;
  },
  expectStatus = 201,
): Promise<string> {
  const bytes = PDF_BYTES;
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const fileName = o.fileName ?? `${o.number}.pdf`;
  const intent = await page.request.post("/api/v1/uploads", {
    headers: { origin },
    data: {
      purpose: "invoice_document",
      fileName,
      contentType: "application/pdf",
      sizeBytes: bytes.byteLength,
    },
  });
  expect(intent.status(), await intent.text()).toBe(201);
  const i = (await intent.json()) as { uploadId: string; clientToken: string; uploadUrl: string };
  const put = await page.request.put(i.uploadUrl, {
    headers: { authorization: `Bearer ${i.clientToken}`, "content-type": "application/pdf" },
    data: bytes,
  });
  expect(put.status()).toBe(200);
  const done = await page.request.post(`/api/v1/uploads/${i.uploadId}/complete`, {
    headers: { origin },
    data: {},
  });
  expect(done.status(), await done.text()).toBe(200);
  const r = await api(page, "POST", "/api/v1/admin/finance/invoices", {
    orderId: o.orderId,
    type: o.type ?? "commercial",
    number: o.number,
    amountMinor: o.amountMinor,
    currency: "USD",
    issuedAt: new Date(Date.now() - DAY).toISOString(),
    uploadId: i.uploadId,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(expectStatus);
  return (r.body as { id?: string } | null)?.id ?? "";
}
