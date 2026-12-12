// T5-23 / T5-24 QA fixtures (package D: M5 permission matrix, concurrency, impersonation, platform screens). Every
// helper builds fictional companies, users and money / dispute / support records of its own in the run's throwaway
// database (16-letter random tokens, @example.test addresses), the way the M5 services leave them, and talks to the
// running app through real Better Auth sessions (staff complete TOTP enrolment, AUTH-09/10). Seed rows are only read.
// Nothing here is shipped code; tests/api/_finance.ts, _disputes.ts and _support.ts are the API-test equivalents.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext } from "@playwright/test";
import type { OrderStatus, PaymentStatus, StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db, totp } from "../auth/helpers";
import { authPost } from "../remote";

export { db };

export const DAY = 86_400_000;
export const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

export const BUYER_ROLES = ["owner", "manager", "viewer"] as const;
export const SUP_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;
export const STAFF_ROLES: StaffRole[] = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "finance",
  "disputes",
  "support",
];
export type BuyerRole = (typeof BUYER_ROLES)[number];
export type SupRole = (typeof SUP_ROLES)[number];
export type Actor = "guest" | `buyer:${BuyerRole}` | `supplier:${SupRole}` | `staff:${StaffRole}`;
export const ACTORS: Actor[] = [
  "guest",
  ...BUYER_ROLES.map((r) => `buyer:${r}` as const),
  ...SUP_ROLES.map((r) => `supplier:${r}` as const),
  ...STAFF_ROLES.map((r) => `staff:${r}` as const),
];
export const buyers = (rs: BuyerRole[]): Actor[] => rs.map((r) => `buyer:${r}` as const);
export const sups = (rs: SupRole[]): Actor[] => rs.map((r) => `supplier:${r}` as const);
export const staff = (rs: StaffRole[]): Actor[] => rs.map((r) => `staff:${r}` as const);

export const B = "/api/v1/buyer";
export const S = "/api/v1/supplier";
export const A = "/api/v1/admin";
export const SU = "/api/v1/support";

// ---- HTTP ----------------------------------------------------------------------------------------------------------

export interface Res {
  status: number;
  reason: string | null;
  code: string | null;
  body: Record<string, unknown> | null;
  headers: Record<string, string>;
}
export type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

const contexts: APIRequestContext[] = [];
/** Disposes every API context opened by the current test (call from afterEach). */
export async function disposeContexts() {
  await Promise.all(contexts.splice(0).map((c) => c.dispose()));
}

/** A cookie jar of its own with its own client IP (auth rate limits are per IP) and the Origin a browser sends. */
export async function newCtx(): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL!).origin,
    },
  });
  contexts.push(ctx);
  return ctx;
}

export async function userCtx(email: string) {
  const ctx = await newCtx();
  const r = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(r.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** Signs a staff user in through Better Auth; `enrol` completes first-time TOTP (AUTH-09/10). */
export async function staffSignIn(email: string, enrol = true) {
  const ctx = await newCtx();
  const s = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD, rememberMe: false, portal: "staff" },
  });
  expect(s.status(), "staff sign-in").toBe(200);
  if (enrol) {
    const enable = await authPost(ctx, "/api/auth/two-factor/enable", {
      data: { password: TEST_PASSWORD },
    });
    expect(enable.status(), "two-factor enable").toBe(200);
    const secret = new URL(((await enable.json()) as { totpURI: string }).totpURI).searchParams.get(
      "secret",
    )!;
    const verify = await authPost(ctx, "/api/auth/two-factor/verify-totp", () => ({
      data: { code: totp(secret) },
    }));
    expect(verify.status(), "two-factor verify").toBe(200);
  }
  return ctx;
}

/** A new staff member with `roles`, signed in (2FA verified unless `enrol` is false). */
export async function staffCtx(roles: StaffRole[], tag: string, enrol = true) {
  const u = await createUser({
    tag,
    name: `Staff ${roles.join("+")} (fictional)`,
    staffRoles: roles,
  });
  const ctx = await staffSignIn(u.email, enrol);
  return { ctx, user: u };
}

/** One request; writes carry a fresh Idempotency-Key (several M5 writes require one; a unique key never replays). */
export async function call(
  ctx: APIRequestContext,
  method: Method,
  url: string,
  data?: unknown,
  headers: Record<string, string> = {},
): Promise<Res> {
  const write = method !== "GET";
  const res = await ctx.fetch(url, {
    method,
    headers: { ...(write ? { "idempotency-key": randomUUID() } : {}), ...headers },
    maxRedirects: 0,
    ...(data !== undefined
      ? { data }
      : method === "POST" || method === "PUT" || method === "PATCH"
        ? { data: {} }
        : {}),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const err = body?.error as { code?: string; details?: { reason?: string } } | undefined;
  return {
    status: res.status(),
    reason: err?.details?.reason ?? null,
    code: err?.code ?? null,
    body,
    headers: res.headers(),
  };
}

// ---- companies and people ------------------------------------------------------------------------------------------

export interface Person {
  id: string;
  email: string;
}

export async function buyerCompany(t: string, roles: readonly BuyerRole[] = BUYER_ROLES) {
  const company = await db.buyerCompany.create({
    data: {
      id: randomUUID(),
      name: `M5 Buyer ${t} GmbH (fictional)`,
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
      contactName: "Lena Fictional",
      contactPhone: "+4940123456",
      contactEmail: `m5.contact.${t}@example.test`,
      targetMarkets: ["EU"],
    },
  });
  const members = {} as Record<BuyerRole, Person>;
  for (const role of roles) {
    const u = await createUser({
      tag: `m5-b${role}-${t.slice(0, 6)}`,
      name: `Buyer ${role} ${t.slice(0, 6)} (fictional)`,
    });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        companyKind: "buyer",
        buyerCompanyId: company.id,
        role,
      },
    });
    members[role] = u;
  }
  return { id: company.id, publicId: company.publicId, name: company.name, ...members };
}
export type BuyerCo = Awaited<ReturnType<typeof buyerCompany>>;

export async function supplierCompany(t: string, roles: readonly SupRole[] = ["owner"]) {
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `M5 Supplier ${t} Ltd (fictional)`,
      brandName: `M5 Supplier ${t.slice(0, 8)}`,
      slug: `m5-sup-${t}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Dhaka",
      district: "Gazipur",
      exportMarkets: ["EU"],
      contactName: "Rahim Fictional",
      contactPhone: "+8801700000000",
      contactEmail: `m5.supplier.${t}@example.test`,
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
  });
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
  const members = {} as Record<SupRole, Person>;
  for (const role of roles) {
    const u = await createUser({
      tag: `m5-s${role}-${t.slice(0, 6)}`,
      name: `Supplier ${role} ${t.slice(0, 6)} (fictional)`,
    });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        companyKind: "supplier",
        supplierCompanyId: company.id,
        role,
      },
    });
    members[role] = u;
  }
  return { id: company.id, publicId: company.publicId, name: company.brandName!, members };
}
export type SupplierCo = Awaited<ReturnType<typeof supplierCompany>>;

/** Buyer company A (owner, manager, viewer), buyer B (owner), supplier S (every role), supplier S2 (owner, finance). */
export async function world() {
  const t = token();
  const buyer = await buyerCompany(t);
  const buyerB = await buyerCompany(token(), ["owner"]);
  const s = await supplierCompany(t, SUP_ROLES);
  const s2 = await supplierCompany(token(), ["owner", "finance"]);
  return { t, buyer, buyerB, s, s2 };
}
export type World = Awaited<ReturnType<typeof world>>;

// ---- trade and money records ---------------------------------------------------------------------------------------

const AFTER_DELIVERY: OrderStatus[] = ["delivered", "payment_cleared", "completed"];

/** An order of `buyer` with `supplier` in `status`, USD 10,500.00 (delivered / confirmed yesterday when delivered). */
export async function order(
  buyer: { id: string; owner: Person },
  supplier: { id: string },
  status: OrderStatus,
  o: { total?: bigint; hasOpenDispute?: boolean } = {},
) {
  const total = o.total ?? 1_050_000n;
  const delivered = AFTER_DELIVERY.includes(status);
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.id,
      supplierId: supplier.id,
      createdById: buyer.owner.id,
      placedByUserId: buyer.owner.id,
      status,
      subtotalMinor: total,
      shippingCostMinor: 0n,
      totalMinor: total,
      currency: "USD",
      fxRateToUsd: "1",
      submittedAt: new Date(Date.now() - 12 * DAY),
      statusChangedAt: new Date(Date.now() - DAY),
      acceptedAt:
        status === "draft" || status === "pending_supplier_acceptance"
          ? null
          : new Date(Date.now() - 10 * DAY),
      deliveredAt: delivered ? new Date(Date.now() - 2 * DAY) : null,
      deliveryConfirmedAt: delivered ? new Date(Date.now() - DAY) : null,
      hasOpenDispute: o.hasOpenDispute ?? false,
      items: {
        create: {
          position: 0,
          name: "Jute shopping bags, natural (fictional) lot",
          quantity: 1,
          unit: "lot",
          unitPriceMinor: total,
          lineTotalMinor: total,
        },
      },
    },
    select: { id: true, publicId: true },
  });
}

/** The order's payment tracking record (D-24: no money moves). */
export async function payment(
  orderId: string,
  status: PaymentStatus,
  o: { amount?: bigint; eligibleAt?: Date | null; hold?: "finance" | "dispute" } = {},
) {
  const amount = o.amount ?? 1_050_000n;
  const received = status !== "awaiting";
  return db.payment.create({
    data: {
      id: randomUUID(),
      orderId,
      amountMinor: amount,
      receivedAmountMinor: received ? amount : 0n,
      currency: "USD",
      status,
      clearanceEligibleAt:
        o.eligibleAt === undefined ? (received ? new Date(Date.now() - DAY) : null) : o.eligibleAt,
      receivedAt: received ? new Date(Date.now() - 6 * DAY) : null,
      clearedAt: status === "cleared" || status === "settled" ? new Date(Date.now() - DAY) : null,
      ...(status === "on_hold"
        ? {
            onHoldFromStatus: "pending_clearance",
            holdSource: o.hold ?? "finance",
            holdReason:
              (o.hold ?? "finance") === "finance" ? "Bank reference check (fictional)" : null,
            heldAt: new Date(),
          }
        : {}),
    },
  });
}

/** Delivered order + Pending Clearance payment eligible since yesterday (CTO D2 predicate true). */
export async function eligible(
  w: { buyer: BuyerCo; s: { id: string } },
  o: { amount?: bigint } = {},
) {
  const ord = await order(w.buyer, w.s, "delivered", { total: o.amount });
  const pay = await payment(ord.id, "pending_clearance", { amount: o.amount });
  return { order: ord, payment: pay };
}

/** Completed order + Cleared payment (ready for a settlement). */
export async function cleared(buyer: BuyerCo, supplier: { id: string }, amount = 1_050_000n) {
  const ord = await order(buyer, supplier, "completed", { total: amount });
  const pay = await payment(ord.id, "cleared", { amount });
  return { order: ord, payment: pay };
}

/** A settlement row of `supplier` over fresh Cleared payments, in `status`, as STL-02 / STL-04 leave it. */
export async function settlement(
  buyer: BuyerCo,
  supplier: { id: string },
  status: "scheduled" | "processing" | "failed" | "paid",
  o: { amount?: bigint; createdById?: string } = {},
) {
  const amount = o.amount ?? 1_050_000n;
  const c = await cleared(buyer, supplier, amount);
  const approved = status !== "scheduled";
  const s = await db.settlement.create({
    data: {
      supplierId: supplier.id,
      periodStart: new Date(Date.now() - 30 * DAY),
      periodEnd: new Date(),
      grossMinor: amount,
      feesMinor: 0n,
      netMinor: amount,
      currency: "USD",
      netUsdMinor: amount,
      bankLast4: "4417",
      status,
      requiresSecondApproval: amount > 5_000_000n,
      createdById: o.createdById ?? null,
      firstApprovedAt: approved ? new Date(Date.now() - 60_000) : null,
      failedAt: status === "failed" ? new Date() : null,
      failedReason: status === "failed" ? "Beneficiary account closed (fictional)" : null,
      paidAt: status === "paid" ? new Date() : null,
      payoutReference: status === "paid" ? `BEFTN-${token().slice(0, 8)}` : null,
      items: {
        create: {
          orderId: c.order.id,
          paymentId: c.payment.id,
          grossMinor: amount,
          feeMinor: 0n,
          netMinor: amount,
        },
      },
    },
  });
  if (status === "paid")
    await db.payment.update({ where: { id: c.payment.id }, data: { status: "settled" } });
  return { ...s, order: c.order, payment: c.payment };
}

/** A private file row as UPL-02 leaves it (`ready`, owned by the uploader). */
export async function upload(
  purpose: "dispute_evidence" | "invoice_document" | "ticket_attachment" | "payment_receipt",
  ownerId: string,
  company: { kind: "buyer" | "supplier"; id: string } | null = null,
) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 4096,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `m5-${purpose}-${id.slice(0, 6)}.pdf`,
      purpose,
      status: "ready",
      ownerId,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
    },
  });
}

/** An invoice record of the order with its attached `invoice_document` PDF (as INV-04 leaves it). */
export async function invoice(orderId: string, issuedById: string, o: { amount?: bigint } = {}) {
  const f = await upload("invoice_document", issuedById);
  const inv = await db.invoice.create({
    data: {
      orderId,
      type: "commercial",
      number: `CI-${token().slice(0, 8).toUpperCase()}`,
      amountMinor: o.amount ?? 1_050_000n,
      currency: "USD",
      fileObjectId: f.id,
      issuedAt: new Date(Date.now() - DAY),
      issuedById,
    },
  });
  await db.fileObject.update({
    where: { id: f.id },
    data: { status: "attached", attachedType: "Invoice", attachedId: inv.id },
  });
  return { ...inv, file: f };
}

export type DisputeStatusValue = "open" | "investigating" | "waiting_info" | "resolved" | "closed";

/** A dispute opened by the buyer Owner on the order, in `status` (as dispute-state leaves it). */
export async function dispute(
  ord: { id: string },
  openedBy: Person,
  status: DisputeStatusValue = "open",
  o: {
    claim?: bigint;
    decision?: "partial_refund" | "full_refund" | "claim_rejected";
    refund?: bigint;
  } = {},
) {
  const active = status === "open" || status === "investigating" || status === "waiting_info";
  const done = status === "resolved" || status === "closed";
  const decision = done ? (o.decision ?? "claim_rejected") : null;
  const d = await db.dispute.create({
    data: {
      orderId: ord.id,
      openedById: openedBy.id,
      openedByKind: "buyer",
      category: "damaged",
      description: "Cartons crushed on arrival (fictional).",
      amountClaimedMinor: o.claim ?? 300_000n,
      currency: "USD",
      status,
      investigationStartedAt: status === "open" ? null : new Date(Date.now() - DAY),
      infoRequestedFrom: status === "waiting_info" ? "supplier" : null,
      infoRequestedAt: status === "waiting_info" ? new Date() : null,
      decision,
      refundAmountMinor: decision && decision !== "claim_rejected" ? (o.refund ?? 200_000n) : null,
      resolutionNotes: done ? "Decided on the evidence (fictional)." : null,
      resolvedAt: done ? new Date(Date.now() - DAY) : null,
      closedAt: status === "closed" ? new Date() : null,
    },
  });
  if (active) await db.order.update({ where: { id: ord.id }, data: { hasOpenDispute: true } });
  return d;
}

/** An evidence row with an attached `dispute_evidence` file uploaded by `by` (a party member). */
export async function evidence(
  d: { id: string },
  by: Person,
  company: { kind: "buyer" | "supplier"; id: string },
) {
  const f = await upload("dispute_evidence", by.id, company);
  const e = await db.evidence.create({
    data: {
      disputeId: d.id,
      uploadedById: by.id,
      fileObjectId: f.id,
      note: "Photo of the crushed cartons (fictional)",
    },
  });
  await db.fileObject.update({
    where: { id: f.id },
    data: { status: "attached", attachedType: "Dispute", attachedId: d.id },
  });
  return { evidence: e, file: f };
}

/** A support ticket of `requester` with its opening message (as RTKT-02 / TKT-03 leave it). */
export async function ticket(
  requester: Person,
  o: {
    category?: string;
    status?: "open" | "assigned" | "pending" | "resolved" | "closed";
    assigneeId?: string | null;
    buyerCompanyId?: string;
    priority?: "low" | "medium" | "high" | "urgent";
  } = {},
) {
  const status = o.status ?? "open";
  const now = new Date();
  const t = await db.ticket.create({
    data: {
      requesterId: requester.id,
      companyKind: o.buyerCompanyId ? "buyer" : null,
      buyerCompanyId: o.buyerCompanyId ?? null,
      channel: "web",
      category: o.category ?? "order",
      priority: o.priority ?? "medium",
      status,
      assigneeId: o.assigneeId ?? null,
      subject: `M5 matrix ticket ${token().slice(0, 6)} (fictional)`,
      description: "The consolidated shipment needs a new booking date (fictional).",
      firstResponseDue: new Date(now.getTime() + 8 * 3_600_000),
      resolutionDue: new Date(now.getTime() + 3 * DAY),
      ...(status === "resolved" || status === "closed"
        ? {
            resolvedAt: now,
            resolutionType: "answered" as const,
            resolutionSummary: "Explained the booking rules (fictional).",
          }
        : {}),
      ...(status === "closed" ? { closedAt: now } : {}),
      ...(status === "pending" ? { slaPausedAt: now } : {}),
    },
  });
  await db.ticketMessage.create({
    data: { ticketId: t.id, senderId: requester.id, body: "Opening message (fictional)." },
  });
  return t;
}

export const escalation = (
  ticketId: string,
  targetTeam: "operations" | "finance" | "verification" | "disputes",
) =>
  db.ticketEscalation.create({
    data: { ticketId, targetTeam, reason: "Needs the target team (fictional)." },
  });

/** Audit actions written for an entity, oldest first. */
export const auditOf = async (entityId: string) =>
  (
    await db.auditLog.findMany({
      where: { entityId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    })
  ).map((a) => a.action);
