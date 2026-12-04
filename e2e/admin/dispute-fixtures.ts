// Fixtures for the M5 dispute journeys (T5-21: WF-072/106, WF-073/107, WF-105, WF-108, WF-109; CRON-08). Every test
// builds its own fictional world in the run's throwaway database: a buyer company (owner, manager, viewer), a second
// buyer company, a Verified supplier with every role the dispute keys distinguish (owner, manager, sales, logistics,
// finance), a second supplier, and orders with a payment tracking row written straight to the tables (like
// tests/api/_disputes.ts). Names carry a 16-letter token so searches (ADSP-01 `q`, PAY-04 `q`) return only the test's
// own rows and the five viewport projects never share or race on records. Disputes are opened through the REAL API
// (DSP-01/02) unless the test is about the intake screen itself. Remote runs skip these specs (NEEDS_STAFF_FIXTURE).
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { DisputeCategory, OrderStatus, PaymentStatus, StaffRole } from "@tenzen/shared";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { createUser, db } from "../auth/helpers";
import { apiSession, baseOrigin, signInOn, token } from "../journeys/m3-helpers";
import { staffPage } from "./fixtures";
import { makeOrder as makeOpsOrder, type Parties } from "./order-fixtures";

export { db, token };

export const DAY = 86_400_000;

export interface Person {
  id: string;
  email: string;
  name: string;
}

async function person(tag: string, name: string, staffRoles?: StaffRole[]): Promise<Person> {
  const u = await createUser({ tag, name, ...(staffRoles ? { staffRoles } : {}) });
  return { id: u.id, email: u.email, name };
}

type BuyerRole = "owner" | "manager" | "viewer";
type SupplierRole = "owner" | "manager" | "sales" | "logistics" | "finance";

async function buyerCo(tok: string, label: string, roles: readonly BuyerRole[]) {
  const name = `${label} ${tok} Home GmbH (fictional)`;
  const company = await db.buyerCompany.create({
    data: { id: randomUUID(), name, businessType: "importer", country: "DE", city: "Hamburg" },
  });
  const people = {} as Record<BuyerRole, Person>;
  for (const role of roles) {
    const p = await person(
      `dsp-b${role.slice(0, 3)}-${tok.slice(0, 6)}`,
      `Buyer ${role} ${tok.slice(0, 5)} (fictional)`,
    );
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: p.id,
        companyKind: "buyer",
        buyerCompanyId: company.id,
        role,
      },
    });
    people[role] = p;
  }
  return { id: company.id, publicId: company.publicId, name, ...people };
}

async function supplierCo(tok: string, label: string, roles: readonly SupplierRole[]) {
  const name = `${label} ${tok} Jute Mills Ltd (fictional)`;
  const suffix = randomUUID().slice(0, 8);
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: name,
      brandName: name,
      slug: `dsp-e2e-${suffix}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Dhaka",
      district: "Narayanganj",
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
  const people = {} as Record<SupplierRole, Person>;
  for (const role of roles) {
    const p = await person(
      `dsp-s${role.slice(0, 3)}-${tok.slice(0, 6)}`,
      `Supplier ${role} ${tok.slice(0, 5)} (fictional)`,
    );
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: p.id,
        companyKind: "supplier",
        supplierCompanyId: company.id,
        role,
      },
    });
    people[role] = p;
  }
  return { id: company.id, publicId: company.publicId, name, ...people };
}

/** The parties of one dispute test (all fictional, all new). */
export async function disputeWorld(tok = token()) {
  const buyer = await buyerCo(tok, "Hamburg", ["owner", "manager", "viewer"]);
  const otherBuyer = await buyerCo(tok, "Rotterdam", ["owner"]);
  const supplier = await supplierCo(tok, "Rupsha", [
    "owner",
    "manager",
    "sales",
    "logistics",
    "finance",
  ]);
  const otherSupplier = await supplierCo(tok, "Khulna", ["owner"]);
  // A Disputes staff member who must receive the in-app notices (BR-NOT-12); no session needed.
  const disputesStaff = await person(
    `dsp-staff-${tok.slice(0, 6)}`,
    `Dina Disputes ${tok.slice(0, 6)} (fictional)`,
    ["disputes"],
  );
  return { tok, buyer, otherBuyer, supplier, otherSupplier, disputesStaff };
}
export type DisputeWorld = Awaited<ReturnType<typeof disputeWorld>>;

export interface OrderOptions {
  payment?: PaymentStatus | null;
  /** Payment `clearance_eligible_at` (default: 1 hour ago, so a pending_clearance payment is eligible). */
  eligibleAt?: Date;
  totalMinor?: bigint;
}

/** An order of the world's buyer with its supplier in `status` ($2,500.00) and, optionally, a payment row. */
export async function disputeOrder(w: DisputeWorld, status: OrderStatus, o: OrderOptions = {}) {
  const p: Parties = {
    tok: w.tok,
    buyerCompanyId: w.buyer.id,
    buyerName: w.buyer.name,
    buyerUserId: w.buyer.owner.id,
    supplierId: w.supplier.id,
    supplierName: w.supplier.name,
  };
  const order = await makeOpsOrder(p, status, o.totalMinor ? { totalMinor: o.totalMinor } : {});
  if (["delivered", "payment_cleared", "completed"].includes(status)) {
    await db.order.update({
      where: { id: order.id },
      data: {
        deliveredAt: new Date(Date.now() - 2 * DAY),
        deliveryConfirmedAt: new Date(Date.now() - DAY),
      },
    });
  }
  let payment: { id: string } | null = null;
  const ps = o.payment === undefined ? "received" : o.payment;
  if (ps) {
    payment = await db.payment.create({
      data: {
        id: randomUUID(),
        orderId: order.id,
        amountMinor: order.totalMinor,
        currency: "USD",
        status: ps,
        clearanceEligibleAt: o.eligibleAt ?? new Date(Date.now() - 3_600_000),
        receivedAt: ps === "awaiting" ? null : new Date(Date.now() - DAY),
      },
    });
  }
  return { order, orderId: order.publicId, payment };
}

async function ok(res: Awaited<ReturnType<APIRequestContext["post"]>>, status = 200) {
  const text = await res.text();
  expect(res.status(), text).toBe(status);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/** DSP-01 / DSP-02 through the real API as `who` (no evidence). Returns the DSP- id. */
export async function openDisputeApi(
  who: Person,
  side: "buyer" | "supplier",
  orderId: string,
  body: { category?: DisputeCategory; description?: string; amountClaimedMinor?: number } = {},
): Promise<string> {
  const api = await apiSession(who.email);
  try {
    const d = await ok(
      await api.post(`/api/v1/${side}/orders/${orderId}/disputes`, {
        headers: { "idempotency-key": randomUUID() },
        data: {
          category: body.category ?? "short_shipment",
          description:
            body.description ?? "Two cartons of 200 bags each were missing on arrival (fictional).",
          ...(body.amountClaimedMinor ? { amountClaimedMinor: body.amountClaimedMinor } : {}),
        },
      }),
      201,
    );
    return d.id as string;
  } finally {
    await api.dispose();
  }
}

/** A raw POST as `who` (status and parsed body), for permission checks. */
export async function partyPost(who: Person, path: string, data: unknown) {
  const api = await apiSession(who.email);
  try {
    const res = await api.post(path, { headers: { "idempotency-key": randomUUID() }, data });
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; details?: { reason?: string } };
    } | null;
    return {
      status: res.status(),
      code: body?.error?.code ?? null,
      reason: body?.error?.details?.reason ?? null,
      body,
    };
  } finally {
    await api.dispose();
  }
}

/** A raw GET as `who`. */
export async function partyGet(who: Person, path: string) {
  const api = await apiSession(who.email);
  try {
    const res = await api.get(path);
    return {
      status: res.status(),
      body: (await res.json().catch(() => null)) as Record<string, unknown> | null,
    };
  } finally {
    await api.dispose();
  }
}

/** A page in a new browser context with the current project's viewport (a second actor in the same test). */
export async function newActorPage(browser: Browser) {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    extraHTTPHeaders: use.extraHTTPHeaders ?? {},
  });
  return ctx.newPage();
}

/** A party signed in on its own page. */
export async function partyPage(browser: Browser, who: Person) {
  const page = await newActorPage(browser);
  await signInOn(page, who.email);
  return page;
}

/** A 2FA-verified staff member with a unique display name, signed in on `page`. */
export async function namedStaff(page: Page, roles: StaffRole[], name: string): Promise<Person> {
  const u = await staffPage(page, roles);
  await db.user.update({ where: { id: u.id }, data: { name } });
  return { id: u.id, email: u.email, name };
}

/** A same-origin staff/party write from the page's own session (status, error code, reason, parsed body). */
export async function pagePost(page: Page, path: string, data: unknown = {}) {
  const res = await page.request.post(path, {
    data,
    headers: { origin: baseOrigin(), "idempotency-key": randomUUID() },
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> & {
    error?: { code?: string; details?: { reason?: string } };
  };
  return {
    status: res.status(),
    code: body?.error?.code ?? null,
    reason: body?.error?.details?.reason ?? null,
    body,
  };
}

/** CRON-08 with the controllable clock (`now` honoured only with APP_ENV development/test). */
export async function runAutoClose(
  request: APIRequestContext,
  at?: Date,
  secret = process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET,
) {
  const q = at ? `?now=${encodeURIComponent(at.toISOString())}` : "";
  return request.get(`/api/cron/disputes-auto-close${q}`, {
    headers: { authorization: `Bearer ${secret}` },
  });
}

export const disputeRow = (publicId: string) =>
  db.dispute.findUniqueOrThrow({ where: { publicId } });
export const paymentRow = (id: string) => db.payment.findUniqueOrThrow({ where: { id } });
export const orderRow = (publicId: string) => db.order.findUniqueOrThrow({ where: { publicId } });

/** Audit actions of one entity, oldest first. */
export const auditOf = async (entityId: string) =>
  (
    await db.auditLog.findMany({
      where: { entityId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map((a) => a.action);

/** In-app notifications about a dispute (data.disputeId), optionally of one user. */
export const noticesOf = (disputePublicId: string, userId?: string) =>
  db.notification.findMany({
    where: {
      ...(userId ? { userId } : {}),
      data: { path: ["disputeId"], equals: disputePublicId },
    },
    orderBy: { createdAt: "asc" },
  });

/** Notification types a user received about a dispute. */
export const noticeTypes = async (disputePublicId: string, userId: string) =>
  (await noticesOf(disputePublicId, userId)).map((n) => n.type);

/** E-mails queued to an address whose subject or text mentions `needle`. */
export const emailsTo = async (email: string, needle: string) =>
  (await db.emailOutbox.findMany({ where: { toEmail: email } })).filter(
    (m) => m.subject.includes(needle) || m.text.includes(needle),
  );
