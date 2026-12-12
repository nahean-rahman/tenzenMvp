// T4-40 QA: the M4 permission matrix through the running app, checked against docs/reviews/M4/scope.md §7 and
// docs/ROLES_AND_PERMISSIONS.md "M4 endpoint keys" (the spec 12 keys win over API_INVENTORY scopes and wireframes):
//   1. every M4 operation in docs/api/openapi.yaml (62: ORD-01..14, BDASH-01, BSHP-01..03, CARR-01, SINQ-08, SINQ-13,
//      SORD-01..12, SSHP-01..07, AORD-01..13, ASHP-01..07, CRON-04/05) for each actor: guest, buyer owner / manager /
//      viewer, supplier owner / manager / sales / logistics / finance / viewer and every staff role (2FA verified).
//      Holders get the success status on a record of their own (state-changing calls get a fresh fixture each), every
//      other signed-in actor 403 `missing_permission` (`staff_only` on the console APIs), guests 401; SORD-08 runs
//      twice (an order kind and a shipping kind, row 5); the operations D-31 approved (ORD-14 FF_SUPPLIER_REVIEWS B-23,
//      AORD-09 FF_ORDER_DOCUMENT_LOCKS B-85, AORD-12 FF_SHIPMENT_REASSIGN B-86, ASHP-06/07 FF_SHIPMENT_INCIDENTS B-32 +
//      FF_ORDER_EXCEPTION_RULES B-84) follow their keys like the rest; with B-85 a document locks on upload, so every
//      SORD-08 / SSHP-07 holder uploads onto an order or shipment of its own; the cron jobs 401 for every session
//      (Bearer CRON_SECRET only) and for a wrong secret;
//   2. UPL-05 reads of the five order purposes per actor, plus a buyer and a supplier of other companies (ADR-009 item
//      3 as amended by T4-07, ADR-010 item 9): `order_document`, `shipment_document`, `delivery_photo` and
//      `order_message_attachment` 302 for both parties and every staff role, `delivery_evidence` only for staff holding
//      `admin.shipments.view`; 404 for everyone else;
//   3. ownership: buyer A on buyer B's orders and shipments, another supplier on S's orders, shipments and inquiry
//      (SINQ-08) are 404, never listed, and change nothing;
//   4. the scope §7 named cases (viewer confirm, logistics accept, sales create shipment, verification / moderator on
//      /admin/shipments, disputes hold vs force status), a suspended supplier (BR-SUP-04 with B-25 / B-90 off: orders
//      continue; the inquiry write SINQ-08 is refused), "view as" read-only on every M4 write (BR-IMP-02), and a
//      password-only staff session refused (`two_factor_required`).
// Authorization, not layout: runs once (1280 px) like the M1..M3 matrices. Every test builds its own fictional
// companies, users and trade records (16-letter random tokens) in the run's throwaway database; seed rows (the Jute
// Bags category) are only read. Each actor uses its own API context and client IP. Skips remotely (NEEDS_STAFF_FIXTURE).
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext } from "@playwright/test";
import type { OrderStatus, ShipmentStatus, StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db, isolateClient, totp } from "../auth/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE, authPost } from "../remote";
import { PDF_BYTES, jutebagsCategory } from "../supplier/helpers";

const ONCE = "chromium-1280";
const DAY = 86_400_000;
const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
const isoDay = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.skip(info.project.name !== ONCE, "authorization matrix runs once");
  await isolateClient(page);
});

// ---- actors --------------------------------------------------------------------------------------------------------

const BUYER_ROLES = ["owner", "manager", "viewer"] as const;
const SUP_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;
const STAFF_ROLES: StaffRole[] = [
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "finance",
  "disputes",
  "support",
];
type BuyerRole = (typeof BUYER_ROLES)[number];
type SupRole = (typeof SUP_ROLES)[number];
type Actor = "guest" | `buyer:${BuyerRole}` | `supplier:${SupRole}` | `staff:${StaffRole}`;
const ACTORS: Actor[] = [
  "guest",
  ...BUYER_ROLES.map((r) => `buyer:${r}` as const),
  ...SUP_ROLES.map((r) => `supplier:${r}` as const),
  ...STAFF_ROLES.map((r) => `staff:${r}` as const),
];
const sup = (rs: SupRole[]): Actor[] => rs.map((r) => `supplier:${r}` as const);
const staff = (rs: StaffRole[]): Actor[] => rs.map((r) => `staff:${r}` as const);

// Key holders (scope §7 / ROLES_AND_PERMISSIONS "M4 endpoint keys" and permission rows).
const B_VIEW: Actor[] = ["buyer:owner", "buyer:manager", "buyer:viewer"]; // buyer.orders.view, buyer.shipments.view
const B_WRITE: Actor[] = ["buyer:owner", "buyer:manager"]; // buyer.orders.place, buyer.orders.confirm_delivery
const B_REVIEW: Actor[] = ["buyer:owner", "buyer:manager"]; // buyer.reviews.write (ORD-14)
const S_ALL = sup([...SUP_ROLES]); // supplier.orders.view, supplier.shipments.view
const S_DECIDE = sup(["owner", "manager"]); // supplier.orders.decide
const S_UPDATE = sup(["owner", "manager", "sales"]); // supplier.orders.update, supplier.inquiries.write
const S_SHIP = sup(["owner", "manager", "logistics"]); // supplier.shipments.write
const S_READY = sup(["owner", "manager", "sales", "logistics"]); // SORD-09: orders.update OR shipments.write (row 3)
const S_INQ_VIEW = sup(["owner", "manager", "sales", "logistics", "viewer"]); // supplier.inquiries.view (no Finance)
const SIGNED_IN = ACTORS.filter((a) => a !== "guest"); // CARR-01: any signed-in user
const T_ALL = staff(STAFF_ROLES); // admin.orders.view
const T_INTERVENE = staff(["super_admin", "operations"]); // admin.orders.intervene
const T_HOLD = staff(["super_admin", "operations", "disputes"]); // admin.orders.hold
const T_SHIP_VIEW = staff(["super_admin", "operations", "finance", "disputes", "support"]); // admin.shipments.view
const T_SHIP_MANAGE = staff(["super_admin", "operations"]); // admin.shipments.manage

// ---- HTTP ----------------------------------------------------------------------------------------------------------

interface Res {
  status: number;
  reason: string | null;
  body: Record<string, unknown> | null;
}
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type Call = [string, Method, string, unknown?];

const contexts: APIRequestContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.dispose()));
});

/** A cookie jar of its own with its own client IP (the auth rate limit is per IP) and the Origin a browser sends. */
async function newCtx(): Promise<APIRequestContext> {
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

async function userCtx(email: string) {
  const ctx = await newCtx();
  const r = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(r.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A staff member signed in through the real Better Auth endpoints; `enrol` completes first-time TOTP (AUTH-09/10). */
async function staffCtx(roles: StaffRole[], tag: string, enrol = true) {
  const u = await createUser({ tag, name: "Staff member (fictional)", staffRoles: roles });
  const ctx = await newCtx();
  const s = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email: u.email, password: TEST_PASSWORD, rememberMe: false, portal: "staff" },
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
  return { ctx, user: u };
}

/** One request. Writes carry a fresh Idempotency-Key (some M4 writes require one; a unique key never replays). */
async function call(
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
  const reason =
    ((body?.error as { details?: { reason?: string } } | undefined)?.details?.reason as
      string | undefined) ?? null;
  return { status: res.status(), reason, body };
}

// ---- fixtures (DB, fictional, per test) ----------------------------------------------------------------------------

interface Person {
  id: string;
  email: string;
}

async function buyerCompany(t: string) {
  const company = await db.buyerCompany.create({
    data: {
      id: randomUUID(),
      name: `Matrix Buyer ${t} GmbH (fictional)`,
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
      contactName: "Lena Fictional",
      contactPhone: "+4940123456",
      contactEmail: `contact.${t}@example.test`,
      targetMarkets: ["EU"],
    },
  });
  const members = {} as Record<BuyerRole, Person>;
  for (const role of BUYER_ROLES) {
    const u = await createUser({
      tag: `m4mx-b${role}-${t.slice(0, 6)}`,
      name: `Buyer ${role} ${t} (fictional)`,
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
  const address = await db.address.create({
    data: {
      buyerCompanyId: company.id,
      type: "ship_to",
      label: "Hamburg warehouse",
      line1: "Hafenstrasse 1 (fictional)",
      city: "Hamburg",
      postcode: "20457",
      country: "DE",
      contactName: "Lena Fictional",
    },
  });
  return { id: company.id, publicId: company.publicId, addressId: address.id, ...members };
}

async function supplierCompany(
  t: string,
  o: { status?: "active" | "suspended"; roles?: readonly SupRole[]; categoryId?: string } = {},
) {
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Matrix Supplier ${t} Ltd (fictional)`,
      brandName: `Matrix ${t}`,
      slug: `m4-matrix-${t}`,
      companyType: "manufacturer",
      status: o.status ?? "active",
      verificationLevel: "verified",
      division: "Dhaka",
      district: "Gazipur",
      exportMarkets: ["EU"],
      mainCategories: o.categoryId ? [o.categoryId] : [],
      contactName: "Rahim Fictional",
      contactPhone: "+8801700000000",
      contactEmail: `supplier.${t}@example.test`,
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
  });
  const members = {} as Record<SupRole, Person>;
  for (const role of o.roles ?? []) {
    const u = await createUser({
      tag: `m4mx-s${role}-${t.slice(0, 6)}`,
      name: `Supplier ${role} ${t} (fictional)`,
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
  return { id: company.id, publicId: company.publicId, members };
}

/** An approved, public product of the supplier in the seeded Jute Bags leaf (ORD-01 / ORD-13 lines). */
async function product(supplierId: string, categoryId: string) {
  const t = token();
  return db.product.create({
    data: {
      id: randomUUID(),
      supplierId,
      categoryId,
      name: `Matrix jute tote ${t} (fictional)`,
      slug: `m4-matrix-tote-${t}`,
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
    select: { id: true, publicId: true },
  });
}

/** Buyer company B (owner, manager, viewer), supplier S (every role, Verified, active, one product), supplier S2. */
async function world() {
  const t = token();
  const { sub } = await jutebagsCategory();
  const buyer = await buyerCompany(t);
  const s = await supplierCompany(t, { roles: SUP_ROLES, categoryId: sub.id });
  const prod = await product(s.id, sub.id);
  const s2 = await supplierCompany(token(), { roles: ["owner"], categoryId: sub.id });
  return { t, categoryId: sub.id, buyer, s, s2, product: prod };
}
type World = Awaited<ReturnType<typeof world>>;

const POST_ACCEPT: OrderStatus[] = [
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
];
const DELIVERED: OrderStatus[] = ["delivered", "payment_cleared", "completed"];

/** An order of B in `status` (written as the M4 services leave it), USD 2,400.00 + 100.00 shipping. */
async function order(
  w: World,
  status: OrderStatus,
  o: {
    supplierId?: string;
    buyerCompanyId?: string;
    inquiryId?: string;
    productId?: string;
    deliveredDaysAgo?: number;
    confirmed?: boolean;
    onHoldFrom?: OrderStatus;
  } = {},
) {
  const now = Date.now();
  const at = new Date(now - 60_000);
  const draft = status === "draft";
  const lifecycle = status === "on_hold" ? (o.onHoldFrom ?? "processing") : status;
  const delivered = DELIVERED.includes(lifecycle)
    ? new Date(now - (o.deliveredDaysAgo ?? 1) * DAY)
    : null;
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyerCompanyId ?? w.buyer.id,
      supplierId: o.supplierId ?? w.s.id,
      createdById: w.buyer.owner.id,
      placedByUserId: draft ? null : w.buyer.owner.id,
      inquiryId: o.inquiryId ?? null,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 10_000n,
      totalMinor: 250_000n,
      currency: "USD",
      fxRateToUsd: "1",
      incoterm: "FOB",
      paymentTerms: "tt",
      shipTo: {
        addressId: w.buyer.addressId,
        label: "Hamburg warehouse",
        line1: "Hafenstrasse 1 (fictional)",
        city: "Hamburg",
        postcode: "20457",
        country: "DE",
        contactName: "Lena Fictional",
      },
      submittedAt: draft ? null : at,
      statusChangedAt: at,
      acceptanceDeadline: draft ? null : new Date(now + 5 * DAY),
      acceptedAt: POST_ACCEPT.includes(lifecycle) ? at : null,
      processingStartedAt: POST_ACCEPT.includes(lifecycle) && lifecycle !== "accepted" ? at : null,
      deliveredAt: delivered,
      autoConfirmDueAt: delivered && !o.confirmed ? new Date(delivered.getTime() + 7 * DAY) : null,
      deliveryConfirmedAt: o.confirmed ? at : null,
      deliveryCondition: o.confirmed ? "good" : null,
      onHoldFromStatus: status === "on_hold" ? lifecycle : null,
      onHoldAt: status === "on_hold" ? at : null,
      onHoldReason: status === "on_hold" ? "Waiting for the inspection report (fictional)" : null,
      createdAt: at,
      items: {
        create: {
          position: 0,
          productId: o.productId ?? null,
          name: `Matrix jute bags ${w.t} (fictional)`,
          quantity: 2000,
          unit: "pcs",
          unitPriceMinor: 120n,
          lineTotalMinor: 240_000n,
        },
      },
    },
    select: { id: true, publicId: true },
  });
}

/** The D1 payment tracking record of an accepted order (no money moves, D-24). */
const payment = (orderId: string, status: "awaiting" | "pending_clearance" = "awaiting") =>
  db.payment.create({
    data: { id: randomUUID(), orderId, amountMinor: 250_000n, currency: "USD", status },
  });

/** A sea shipment CTG → HAM on the order in `status` (`tracking: null` = BR-SHP-05 Missing tracking once shipped). */
async function shipment(
  orderId: string,
  status: ShipmentStatus,
  o: { tracking?: string | null } = {},
) {
  const tracking = o.tracking === undefined ? `MSKU${randomInt(1_000_000, 9_999_999)}` : o.tracking;
  const shipped = !["preparing", "ready", "booked"].includes(status);
  return db.shipment.create({
    data: {
      id: randomUUID(),
      orderId,
      method: "sea_fcl",
      status,
      carrier: "Maersk (fictional)",
      trackingNumber: tracking,
      trackingAddedAt: tracking ? new Date(Date.now() - DAY) : null,
      missingTracking: !tracking && shipped && status !== "delivered",
      origin: "Chattogram, BD",
      destination: "Hamburg, DE",
      pickupDate: new Date(`${isoDay(-2)}T00:00:00Z`),
      eta: new Date(`${isoDay(20)}T00:00:00Z`),
      deliveredAt: status === "delivered" ? new Date(Date.now() - 4 * DAY) : null,
      events: {
        create: { status, occurredAt: new Date(Date.now() - 60 * 60_000), source: "supplier" },
      },
    },
    select: { id: true, publicId: true },
  });
}

/** A private file row as UPL-02 leaves it (`ready`, owned by the uploader). */
async function file(
  purpose: string,
  ownerId: string,
  company: { kind: "buyer" | "supplier"; id: string } | null,
) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `matrix-${id.slice(0, 8)}.pdf`,
      purpose,
      status: "ready",
      ownerId,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
    },
  });
}
const attach = (fileId: string, type: string, entityId: string) =>
  db.fileObject.update({
    where: { id: fileId },
    data: { status: "attached", attachedType: type, attachedId: entityId },
  });

/** A document row with its attached file on an order or a shipment. */
async function document(
  owner: { type: "order" | "shipment"; id: string },
  uploaderId: string,
  supplierId: string,
) {
  const f = await file(
    owner.type === "order" ? "order_document" : "shipment_document",
    uploaderId,
    { kind: "supplier", id: supplierId },
  );
  const d = await db.document.create({
    data: {
      id: randomUUID(),
      ownerType: owner.type,
      ownerId: owner.id,
      kind: owner.type === "order" ? "pi" : "bl",
      fileObjectId: f.id,
      fileName: f.originalName,
      sizeBytes: 2048,
      uploadedById: uploaderId,
    },
  });
  await attach(f.id, "Document", d.id);
  return { d, f };
}

/** A real order_document upload (UPL-01 → local PUT → UPL-02) attached through SORD-08 by the supplier owner. */
async function realDocument(w: World, orderPublicId: string) {
  const ctx = await userCtx(w.s.members.owner.email);
  const intent = await call(ctx, "POST", "/api/v1/uploads", {
    purpose: "order_document",
    fileName: `matrix-pi-${w.t.slice(0, 6)}.pdf`,
    contentType: "application/pdf",
    sizeBytes: PDF_BYTES.byteLength,
  });
  expect(intent.status, JSON.stringify(intent.body)).toBe(201);
  const put = await ctx.put(intent.body!.uploadUrl as string, {
    headers: {
      authorization: `Bearer ${intent.body!.clientToken as string}`,
      "content-type": "application/pdf",
    },
    data: PDF_BYTES,
  });
  expect(put.status()).toBe(200);
  expect(
    (await call(ctx, "POST", `/api/v1/uploads/${intent.body!.uploadId as string}/complete`)).status,
  ).toBe(200);
  const doc = await call(ctx, "POST", `/api/v1/supplier/orders/${orderPublicId}/documents`, {
    uploadId: intent.body!.uploadId,
    kind: "pi",
  });
  expect(doc.status, JSON.stringify(doc.body)).toBe(201);
  return intent.body!.uploadId as string;
}

async function inquiry(w: World, o: { supplierId?: string; buyerCompanyId?: string } = {}) {
  const id = randomUUID();
  const at = new Date(Date.now() - 60_000);
  const row = await db.inquiry.create({
    data: {
      id,
      buyerCompanyId: o.buyerCompanyId ?? w.buyer.id,
      supplierId: o.supplierId ?? w.s.id,
      createdById: w.buyer.owner.id,
      quantity: 2000,
      unit: "pcs",
      status: "replied",
      lastMessageAt: at,
      createdAt: at,
    },
  });
  await db.message.create({
    data: {
      id: randomUUID(),
      threadType: "inquiry",
      threadId: id,
      senderId: w.buyer.owner.id,
      body: `Matrix inquiry ${w.t} (fictional)`,
      attachmentFileIds: [],
      createdAt: at,
    },
  });
  return row;
}

/** An open manual Ops flag on the order (AORD-10 as it writes it). */
const orderFlag = (orderId: string, by: string) =>
  db.flagHit.create({
    data: {
      targetType: "order",
      targetId: orderId,
      orderId,
      orderFlagType: "production_delay",
      action: "flag",
      reason: "Production is two weeks late (fictional)",
      status: "open",
      createdById: by,
    },
  });

const convertBody = {
  currency: "USD",
  lines: [
    {
      name: "Jute shopping bag, natural (fictional)",
      quantity: 1000,
      unit: "pcs",
      unitPrice: { amountMinor: 150, currency: "USD" },
    },
  ],
  incoterm: "FOB",
  paymentTerms: "tt",
};

// ---- the matrix runner ---------------------------------------------------------------------------------------------

interface Op {
  id: string;
  /** Key holders. */
  holders: Actor[];
  /** Success status for a holder. */
  ok?: number;
  /** A console API (auth "staff"): non-staff are refused with `staff_only`. */
  admin?: boolean;
  /** One call; `holder` = the actor holds the key, so state-changing calls target a fresh record of its own. */
  run: (ctx: APIRequestContext, holder: boolean, actor: Actor) => Promise<Res>;
}

function expected(op: Op, actor: Actor): { status: number; reason?: string } {
  if (op.holders.includes(actor)) return { status: op.ok ?? 200 };
  if (actor === "guest") return { status: 401 };
  return {
    status: 403,
    reason: op.admin && !actor.startsWith("staff:") ? "staff_only" : "missing_permission",
  };
}

interface Sessions {
  ctx: Map<Actor, APIRequestContext>;
  /** The user behind each signed-in actor (uploads are owned by their uploader). */
  user: Map<Actor, string>;
}

async function sessions(w: World): Promise<Sessions> {
  const ctx = new Map<Actor, APIRequestContext>();
  const user = new Map<Actor, string>();
  ctx.set("guest", await newCtx());
  await Promise.all([
    ...BUYER_ROLES.map(async (r) => {
      ctx.set(`buyer:${r}`, await userCtx(w.buyer[r].email));
      user.set(`buyer:${r}`, w.buyer[r].id);
    }),
    ...SUP_ROLES.map(async (r) => {
      ctx.set(`supplier:${r}`, await userCtx(w.s.members[r].email));
      user.set(`supplier:${r}`, w.s.members[r].id);
    }),
    ...STAFF_ROLES.map(async (r) => {
      const s = await staffCtx([r], `m4mx-${r.replace(/_/g, "-")}-${w.t.slice(0, 6)}`);
      ctx.set(`staff:${r}`, s.ctx);
      user.set(`staff:${r}`, s.user.id);
    }),
  ]);
  return { ctx, user };
}

/** Runs every op as every actor (actors in parallel, each actor's ops in order) and returns the mismatches. */
async function runMatrix(ops: Op[], s: Sessions) {
  const failures: string[] = [];
  let checked = 0;
  await Promise.all(
    ACTORS.map(async (actor) => {
      for (const op of ops) {
        const want = expected(op, actor);
        const holder = op.holders.includes(actor);
        const r = await op.run(s.ctx.get(actor)!, holder, actor);
        checked++;
        const err =
          (r.body?.error as { code?: string; message?: string; details?: unknown } | undefined) ??
          undefined;
        const why = r.reason
          ? ` (${r.reason})`
          : err?.code
            ? ` (${err.code}: ${err.message ?? ""} ${JSON.stringify(err.details ?? {})})`
            : "";
        if (r.status !== want.status)
          failures.push(`${op.id} as ${actor}: ${r.status}${why}, expected ${want.status}`);
        else if (want.reason && r.reason !== want.reason)
          failures.push(`${op.id} as ${actor}: 403 reason ${r.reason}, expected ${want.reason}`);
      }
    }),
  );
  return { failures: failures.sort(), checked };
}

let totalChecks = 0;
function report(label: string, out: { failures: string[]; checked: number }, ops: Op[]) {
  expect(out.checked, `${label}: every actor × every op ran`).toBe(ops.length * ACTORS.length);
  totalChecks += out.checked;
  test
    .info()
    .annotations.push({
      type: "checks",
      description: `${label}: ${out.checked} (${ops.length} ops × ${ACTORS.length} actors)`,
    });
  expect(out.failures, `${label}\n${out.failures.join("\n")}`).toEqual([]);
}

const B = "/api/v1/buyer";
const S = "/api/v1/supplier";
const A = "/api/v1/admin";

// ---- 1. API matrix -------------------------------------------------------------------------------------------------

test.describe("@WF-020 @WF-022 @WF-023 @WF-024 @WF-025 @WF-026 @WF-027 @WF-095 M4 buyer order and shipment APIs × every role", () => {
  test("@WF-020 @WF-022 @WF-023 @WF-024 @WF-025 @WF-026 @WF-027 @WF-095 ORD-01..13, BDASH-01, BSHP-01..03, CARR-01 and ORD-14 answer each actor per buyer.orders.* / buyer.shipments.view / buyer.reviews.write (ORD-14: FF_SUPPLIER_REVIEWS, B-23)", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    // Shared records: a cart Draft for a third supplier (ORD-01 below adds to the Draft for S, not this one), a live
    // In Transit order with a shipment, payment, a real document and a message, and a Missing-tracking shipment.
    const s3 = await supplierCompany(token());
    const sharedDraft = await order(w, "draft", { supplierId: s3.id });
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    await payment(live.id);
    await realDocument(w, live.publicId);
    const pending = await order(w, "pending_supplier_acceptance");
    const completed = await order(w, "completed", { productId: w.product.id, confirmed: true });
    const noTrackOrder = await order(w, "shipped");
    const noTrack = await shipment(noTrackOrder.id, "picked_up", { tracking: null });
    /** A fresh cart Draft (one per buyer company and supplier, D6: each holder's own supplier). */
    const freshDraft = async () =>
      order(w, "draft", { supplierId: (await supplierCompany(token())).id });
    const confirmable = async () => {
      const o = await order(w, "in_transit");
      await shipment(o.id, "in_transit");
      await payment(o.id);
      return o;
    };
    const ops: Op[] = [
      {
        id: "ORD-01 POST direct order request",
        holders: B_WRITE,
        ok: 201,
        // A holder orders from a supplier of its own: the first line for a supplier creates the Draft (201), a later
        // one adds to it (200), and the actors run in parallel.
        run: async (c, h) => {
          const target = h ? await supplierCompany(token(), { categoryId: w.categoryId }) : w.s;
          const p = h ? await product(target.id, w.categoryId) : w.product;
          return call(c, "POST", `${B}/orders`, {
            supplierId: target.publicId,
            lines: [{ productId: p.publicId, quantity: 600 }],
          });
        },
      },
      {
        id: "ORD-02 PATCH draft",
        holders: B_WRITE,
        run: async (c, h) =>
          call(c, "PATCH", `${B}/orders/${(h ? await freshDraft() : sharedDraft).publicId}`, {
            version: 1,
            incoterm: "CIF",
          }),
      },
      {
        id: "ORD-03 POST submit",
        holders: B_WRITE,
        run: async (c, h) =>
          call(c, "POST", `${B}/orders/${(h ? await freshDraft() : sharedDraft).publicId}/submit`, {
            version: 1,
          }),
      },
      {
        id: "ORD-04 DELETE draft",
        holders: B_WRITE,
        ok: 204,
        run: async (c, h) =>
          call(c, "DELETE", `${B}/orders/${(h ? await freshDraft() : sharedDraft).publicId}`),
      },
      { id: "ORD-05 GET list", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/orders`) },
      {
        id: "ORD-06 GET detail",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/orders/${live.publicId}`),
      },
      {
        id: "ORD-07 POST cancel",
        holders: B_WRITE,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${B}/orders/${(h ? await order(w, "pending_supplier_acceptance") : pending).publicId}/cancel`,
            { reason: "Our budget moved to next season" },
          ),
      },
      {
        id: "ORD-08 POST confirm delivery",
        holders: B_WRITE,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${B}/orders/${(h ? await confirmable() : live).publicId}/confirm-delivery`,
            { condition: "good" },
          ),
      },
      {
        id: "ORD-09 GET messages",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/orders/${live.publicId}/messages`),
      },
      {
        id: "ORD-10 POST message",
        holders: B_WRITE,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${B}/orders/${live.publicId}/messages`, {
            body: `Matrix buyer message ${w.t}`,
          }),
      },
      {
        id: "ORD-11 GET documents",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/orders/${live.publicId}/documents`),
      },
      {
        id: "ORD-12 GET documents archive",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/orders/${live.publicId}/documents/archive`),
      },
      {
        id: "ORD-13 POST reorder",
        holders: B_WRITE,
        ok: 201,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${B}/orders/${(h ? await order(w, "completed", { productId: w.product.id, confirmed: true }) : completed).publicId}/reorder`,
          ),
      },
      {
        // B-23 (FF_SUPPLIER_REVIEWS, approved D-31): one review per Completed order, so each holder reviews its own.
        id: "ORD-14 POST review",
        holders: B_REVIEW,
        ok: 201,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${B}/orders/${(h ? await order(w, "completed", { productId: w.product.id, confirmed: true }) : completed).publicId}/review`,
            { rating: 5, comment: "On time and as described (fictional)." },
          ),
      },
      {
        id: "BDASH-01 GET dashboard",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/dashboard`),
      },
      {
        id: "BSHP-03 GET shipments",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/shipments`),
      },
      {
        id: "BSHP-01 GET shipment",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/shipments/${liveShp.publicId}`),
      },
      {
        id: "BSHP-02 POST remind supplier",
        holders: B_WRITE,
        // B-89 (FF_REMINDER_LIMITS, approved D-31): one reminder per order per sender side per 24 h, so each holder
        // reminds about a Missing-tracking shipment of its own.
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${B}/shipments/${(h ? await shipment((await order(w, "shipped")).id, "picked_up", { tracking: null }) : noTrack).publicId}/remind-supplier`,
          ),
      },
      {
        id: "CARR-01 GET carriers",
        holders: SIGNED_IN,
        run: (c) => call(c, "GET", "/api/v1/carriers"),
      },
    ];
    report("buyer orders and shipments", await runMatrix(ops, s), ops);
    // The refused writes changed nothing on B's shared records.
    expect(await db.order.findUniqueOrThrow({ where: { id: sharedDraft.id } })).toMatchObject({
      status: "draft",
      version: 1,
      deletedAt: null,
      incoterm: "FOB",
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: live.id } })).toMatchObject({
      status: "in_transit",
      deliveryConfirmedAt: null,
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      "pending_supplier_acceptance",
    );
    expect(await db.order.count({ where: { reorderedFromId: completed.id } })).toBe(0);
    expect(await db.supplierReview.count({ where: { orderId: completed.id } })).toBe(0);
    // Only the two holders posted on the shared thread.
    expect(await db.message.count({ where: { threadType: "order", threadId: live.id } })).toBe(2);
  });
});

test.describe("@WF-045 @WF-049 @WF-050 @WF-051 @WF-052 M4 supplier order and shipment APIs × every role", () => {
  test("@WF-045 @WF-049 @WF-050 @WF-051 @WF-052 SINQ-08, SINQ-13, SORD-01..12 and SSHP-01..07 answer each actor per supplier.orders.* / supplier.shipments.* / supplier.inquiries.* (rows 2..9)", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    const sCo = { kind: "supplier" as const, id: w.s.id };
    const inq = await inquiry(w);
    const pending = await order(w, "pending_supplier_acceptance");
    const accepted = await order(w, "accepted");
    const processing = await order(w, "processing");
    const ready = await order(w, "ready_for_shipment");
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    await payment(live.id);
    const readyShpOrder = await order(w, "ready_for_shipment");
    const readyShp = await shipment(readyShpOrder.id, "ready");
    const delivered = await order(w, "delivered", { deliveredDaysAgo: 4 });
    await shipment(delivered.id, "delivered");
    await payment(delivered.id);
    const fresh = async (status: OrderStatus) => order(w, status);
    // B-85 (FF_ORDER_DOCUMENT_LOCKS, approved D-31): an upload locks, a second upload of the same kind on the same owner
    // is 409 document_locked, so each holder uploads onto a Processing order (or an In Transit shipment) of its own.
    const docTarget = async (h: boolean) => (h ? await fresh("processing") : processing);
    const shpDocTarget = async (h: boolean) => (h ? await withShipment("in_transit", "in_transit") : liveShp);
    const withShipment = async (status: OrderStatus, shp: ShipmentStatus) => {
      const o = await order(w, status);
      return shipment(o.id, shp);
    };
    const ops: Op[] = [
      {
        id: "SINQ-13 GET assignees",
        holders: S_INQ_VIEW,
        run: (c) => call(c, "GET", `${S}/inquiries/assignees`),
      },
      {
        id: "SINQ-08 POST convert to order",
        holders: S_UPDATE,
        ok: 201,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/inquiries/${(h ? await inquiry(w) : inq).publicId}/convert-to-order`,
            convertBody,
          ),
      },
      { id: "SORD-01 GET list", holders: S_ALL, run: (c) => call(c, "GET", `${S}/orders`) },
      {
        id: "SORD-02 GET detail",
        holders: S_ALL,
        run: (c) => call(c, "GET", `${S}/orders/${live.publicId}`),
      },
      {
        id: "SORD-03 POST accept",
        holders: S_DECIDE,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/orders/${(h ? await fresh("pending_supplier_acceptance") : pending).publicId}/accept`,
          ),
      },
      {
        id: "SORD-04 POST reject",
        holders: S_DECIDE,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/orders/${(h ? await fresh("pending_supplier_acceptance") : pending).publicId}/reject`,
            { reason: "We cannot meet the requested lead time" },
          ),
      },
      {
        id: "SORD-05 POST request changes",
        holders: S_UPDATE,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${S}/orders/${pending.publicId}/request-changes`, {
            message: `Matrix: could you accept 45 days lead time? ${w.t}`,
          }),
      },
      {
        id: "SORD-06 POST start processing",
        holders: S_UPDATE,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/orders/${(h ? await fresh("accepted") : accepted).publicId}/start-processing`,
          ),
      },
      {
        id: "SORD-07 POST progress note",
        holders: S_UPDATE,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${S}/orders/${processing.publicId}/progress-notes`, {
            note: `Matrix: cutting done ${w.t}`,
          }),
      },
      {
        id: "SORD-08 POST document (pi: orders.update)",
        holders: S_UPDATE,
        ok: 201,
        run: async (c, h, a) => {
          const f = a.startsWith("supplier:")
            ? (await file("order_document", s.user.get(a)!, sCo)).id
            : randomUUID();
          return call(c, "POST", `${S}/orders/${(await docTarget(h)).publicId}/documents`, {
            uploadId: f,
            kind: "pi",
          });
        },
      },
      {
        id: "SORD-08 POST document (packing_list: shipments.write)",
        holders: S_SHIP,
        ok: 201,
        run: async (c, h, a) => {
          const f = a.startsWith("supplier:")
            ? (await file("order_document", s.user.get(a)!, sCo)).id
            : randomUUID();
          return call(c, "POST", `${S}/orders/${(await docTarget(h)).publicId}/documents`, {
            uploadId: f,
            kind: "packing_list",
          });
        },
      },
      {
        id: "SORD-09 POST mark ready",
        holders: S_READY,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/orders/${(h ? await fresh("processing") : processing).publicId}/mark-ready`,
          ),
      },
      {
        id: "SORD-10 POST remind buyer",
        holders: S_UPDATE,
        // B-89 (FF_REMINDER_LIMITS, approved D-31): one reminder per order per sender side per 24 h, so each holder
        // reminds about a Delivered order of its own.
        run: async (c, h) => {
          let target = delivered;
          if (h) {
            target = await order(w, "delivered", { deliveredDaysAgo: 4 });
            await shipment(target.id, "delivered");
            await payment(target.id);
          }
          return call(c, "POST", `${S}/orders/${target.publicId}/remind-buyer`);
        },
      },
      {
        id: "SORD-11 GET messages",
        holders: S_ALL,
        run: (c) => call(c, "GET", `${S}/orders/${live.publicId}/messages`),
      },
      {
        id: "SORD-12 POST message",
        holders: S_UPDATE,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${S}/orders/${live.publicId}/messages`, {
            body: `Matrix supplier message ${w.t}`,
          }),
      },
      { id: "SSHP-01 GET shipments", holders: S_ALL, run: (c) => call(c, "GET", `${S}/shipments`) },
      {
        id: "SSHP-03 GET shipment",
        holders: S_ALL,
        run: (c) => call(c, "GET", `${S}/shipments/${liveShp.publicId}`),
      },
      {
        id: "SSHP-02 POST create shipment",
        holders: S_SHIP,
        ok: 201,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/orders/${(h ? await fresh("ready_for_shipment") : ready).publicId}/shipments`,
            { method: "sea_fcl", carrier: "Maersk", pickupDate: isoDay(0) },
          ),
      },
      {
        id: "SSHP-04 PATCH shipment",
        holders: S_SHIP,
        run: async (c, h) =>
          call(
            c,
            "PATCH",
            `${S}/shipments/${(h ? await withShipment("ready_for_shipment", "ready") : readyShp).publicId}`,
            { version: 1, trackingNumber: `MSKU${randomInt(1_000_000, 9_999_999)}` },
          ),
      },
      {
        id: "SSHP-05 POST event",
        holders: S_SHIP,
        ok: 201,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/shipments/${(h ? await withShipment("ready_for_shipment", "ready") : readyShp).publicId}/events`,
            {
              status: "picked_up",
              occurredAt: new Date().toISOString(),
              location: "Factory gate (fictional)",
            },
          ),
      },
      {
        id: "SSHP-06 POST delay",
        holders: S_SHIP,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${S}/shipments/${(h ? await withShipment("in_transit", "in_transit") : liveShp).publicId}/delay`,
            { reason: "port_congestion", note: "Berth queue (fictional)", newEta: isoDay(30) },
          ),
      },
      {
        id: "SSHP-07 POST shipment document",
        holders: S_SHIP,
        ok: 201,
        run: async (c, h, a) => {
          const f = a.startsWith("supplier:")
            ? (await file("shipment_document", s.user.get(a)!, sCo)).id
            : randomUUID();
          return call(c, "POST", `${S}/shipments/${(await shpDocTarget(h)).publicId}/documents`, {
            uploadId: f,
            kind: "bl",
          });
        },
      },
    ];
    report("supplier orders and shipments", await runMatrix(ops, s), ops);
    // The refused writes changed nothing on S's shared records.
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("replied");
    expect(await db.order.count({ where: { inquiryId: inq.id } })).toBe(0);
    expect(await db.order.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: "pending_supplier_acceptance",
      rejectReason: null,
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe(
      "accepted",
    );
    expect((await db.order.findUniqueOrThrow({ where: { id: processing.id } })).status).toBe(
      "processing",
    );
    expect(await db.shipment.count({ where: { orderId: ready.id } })).toBe(0);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: readyShp.id } })).toMatchObject({
      status: "ready",
      version: 1,
    });
    expect(await db.shipment.findUniqueOrThrow({ where: { id: liveShp.id } })).toMatchObject({
      delayed: false,
    });
    // Documents: the holders uploaded onto records of their own (3 PIs, 3 packing lists, 3 B/Ls), each locked (B-85);
    // the refused uploads added nothing to the shared order and shipment.
    const holderIds = [...new Set([...S_UPDATE, ...S_SHIP])].map((a) => s.user.get(a)!);
    const uploaded = await db.document.findMany({
      where: { uploadedById: { in: holderIds }, ownerType: { in: ["order", "shipment"] } },
      select: { ownerType: true, kind: true, locked: true },
    });
    expect(uploaded.map((d) => `${d.ownerType}:${d.kind}`).sort()).toEqual(
      [...Array(3).fill("order:pi"), ...Array(3).fill("order:packing_list"), ...Array(3).fill("shipment:bl")].sort(),
    );
    expect(uploaded.every((d) => d.locked)).toBe(true);
    expect(await db.document.count({ where: { ownerType: "order", ownerId: processing.id } })).toBe(0);
    expect(await db.document.count({ where: { ownerType: "shipment", ownerId: liveShp.id } })).toBe(0);
    expect(await db.message.count({ where: { threadType: "order", threadId: live.id } })).toBe(3);
  });
});

test.describe("@WF-068 @WF-069 @WF-070 @WF-091 @WF-098 M4 order and shipment operations × every role", () => {
  test("@WF-068 @WF-069 @WF-070 @WF-091 @WF-098 AORD-01..13 and ASHP-01..07 answer each actor per admin.orders.* / admin.shipments.* (AORD-09 B-85, AORD-12 B-86, ASHP-06/07 B-32 + B-84); CRON-04/05 refuse every session", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    await payment(live.id);
    const processing = await order(w, "processing");
    const pending = await order(w, "pending_supplier_acceptance");
    const held = await order(w, "on_hold", { onHoldFrom: "processing" });
    const sharedFlag = await orderFlag(processing.id, w.buyer.owner.id);
    const fresh = (status: OrderStatus) => order(w, status);
    // B-85: a Processing order with one current locked PI (AORD-09 unlocks one document by id).
    const lockedDoc = async (o: { id: string }) => {
      const { d } = await document({ type: "order", id: o.id }, w.s.members.owner.id, w.s.id);
      return db.document.update({ where: { id: d.id }, data: { locked: true } });
    };
    const sharedLocked = await lockedDoc(processing);
    // B-86: an In Transit order with its shipment, moved to a fresh Processing order of the same parties.
    const reassignable = async () => {
      const o = await order(w, "in_transit");
      return { o, shp: await shipment(o.id, "in_transit"), target: await fresh("processing") };
    };
    // B-32: a shipment with an open EXC- incident (as ASHP-06 leaves it).
    const withIncident = async () => {
      const shp = await shipment((await order(w, "in_transit")).id, "in_transit");
      await db.shipment.update({
        where: { id: shp.id },
        data: { exceptionType: "customs_hold", exceptionReason: "Held at customs (fictional)", exceptionSetAt: new Date() },
      });
      const exc = await db.shipmentException.create({
        data: { shipmentId: shp.id, type: "customs_hold", description: "Held at customs (fictional)" },
      });
      return { shp, exc };
    };
    const sharedIncident = await withIncident();
    const deliverable = async () => {
      const o = await order(w, "in_transit");
      await payment(o.id);
      return shipment(o.id, "in_transit");
    };
    const ops: Op[] = [
      {
        id: "AORD-01 GET orders",
        holders: T_ALL,
        admin: true,
        run: (c) => call(c, "GET", `${A}/orders`),
      },
      {
        id: "AORD-03 GET lifecycle",
        holders: T_ALL,
        admin: true,
        run: (c) => call(c, "GET", `${A}/orders/lifecycle`),
      },
      {
        id: "AORD-02 GET order",
        holders: T_ALL,
        admin: true,
        run: (c) => call(c, "GET", `${A}/orders/${live.publicId}`),
      },
      {
        id: "AORD-04 POST force status",
        holders: T_INTERVENE,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/orders/${(h ? await fresh("processing") : processing).publicId}/force-status`,
            { toStatus: "ready_for_shipment", reason: "Supplier confirmed by phone (fictional)" },
          ),
      },
      {
        id: "AORD-05 POST extend deadline",
        holders: T_INTERVENE,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/orders/${(h ? await fresh("pending_supplier_acceptance") : pending).publicId}/extend-deadline`,
            {
              newDeadline: new Date(Date.now() + 7 * DAY).toISOString(),
              reason: "Supplier asked for two more days",
            },
          ),
      },
      {
        id: "AORD-06 POST hold",
        holders: T_HOLD,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/orders/${(h ? await fresh("processing") : processing).publicId}/hold`,
            { reason: "Payment exception under review" },
          ),
      },
      {
        id: "AORD-07 POST release hold",
        holders: T_HOLD,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/orders/${(h ? await order(w, "on_hold", { onHoldFrom: "processing" }) : held).publicId}/release-hold`,
            { reason: "Review finished, no issue" },
          ),
      },
      {
        id: "AORD-08 POST cancel",
        holders: T_INTERVENE,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/orders/${(h ? await fresh("pending_supplier_acceptance") : pending).publicId}/cancel`,
            { reason: "Duplicate order placed by mistake" },
          ),
      },
      {
        // B-85 (FF_ORDER_DOCUMENT_LOCKS, approved D-31): admin.orders.intervene unlocks one current locked document.
        id: "AORD-09 POST unlock documents",
        holders: T_INTERVENE,
        admin: true,
        run: async (c, h) => {
          const o = h ? await fresh("processing") : processing;
          const d = h ? await lockedDoc(o) : sharedLocked;
          return call(c, "POST", `${A}/orders/${o.publicId}/unlock-documents`, {
            documentId: d.id,
            reason: "Supplier needs to fix the PI",
          });
        },
      },
      {
        id: "AORD-10 POST flag",
        holders: T_INTERVENE,
        admin: true,
        ok: 201,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/orders/${(h ? await fresh("processing") : processing).publicId}/flags`,
            { type: "document_missing", note: "Packing list not uploaded yet" },
          ),
      },
      {
        id: "AORD-13 POST clear flag",
        holders: T_INTERVENE,
        admin: true,
        run: async (c, h) => {
          const o = h ? await fresh("processing") : processing;
          const f = h ? await orderFlag(o.id, w.buyer.owner.id) : sharedFlag;
          return call(c, "POST", `${A}/orders/${o.publicId}/flags/${f.id}/clear`, {
            note: "Resolved with the supplier",
          });
        },
      },
      {
        id: "AORD-11 POST note",
        holders: T_HOLD,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${A}/orders/${live.publicId}/notes`, { body: `Matrix ops note ${w.t}` }),
      },
      {
        // B-86 (FF_SHIPMENT_REASSIGN, approved D-31): admin.orders.intervene moves a shipment of its own fixture.
        id: "AORD-12 POST reassign shipment",
        holders: T_INTERVENE,
        admin: true,
        run: async (c, h) => {
          const r = h ? await reassignable() : { o: live, shp: liveShp, target: processing };
          return call(c, "POST", `${A}/orders/${r.o.publicId}/shipments/${r.shp.publicId}/reassign`, {
            targetOrderId: r.target.publicId,
            reason: "Wrong order (fictional)",
          });
        },
      },
      {
        id: "ASHP-01 GET shipments",
        holders: T_SHIP_VIEW,
        admin: true,
        run: (c) => call(c, "GET", `${A}/shipments`),
      },
      {
        id: "ASHP-02 GET shipment",
        holders: T_SHIP_VIEW,
        admin: true,
        run: (c) => call(c, "GET", `${A}/shipments/${liveShp.publicId}`),
      },
      {
        id: "ASHP-03 POST nudge",
        holders: T_SHIP_MANAGE,
        admin: true,
        // B-89 (FF_REMINDER_LIMITS, approved D-31): one reminder per order per sender side per 24 h, so each holder
        // nudges about an In Transit shipment of its own (Super Admin and Operations are the same Operations side).
        run: async (c, h) =>
          call(c, "POST", `${A}/shipments/${(h ? await shipment((await order(w, "in_transit")).id, "in_transit") : liveShp).publicId}/nudge`, {
            target: "supplier",
            message: "Please add the vessel name",
          }),
      },
      {
        id: "ASHP-04 POST note",
        holders: T_SHIP_MANAGE,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${A}/shipments/${liveShp.publicId}/notes`, {
            body: `Matrix shipment note ${w.t}`,
          }),
      },
      {
        id: "ASHP-05 POST mark delivered",
        holders: T_SHIP_MANAGE,
        admin: true,
        run: async (c, h, a) => {
          const evidence = a.startsWith("staff:")
            ? (await file("delivery_evidence", s.user.get(a)!, null)).id
            : randomUUID();
          return call(
            c,
            "POST",
            `${A}/shipments/${(h ? await deliverable() : liveShp).publicId}/mark-delivered`,
            { evidenceUploadIds: [evidence], reason: "Carrier POD received by email" },
          );
        },
      },
      {
        // B-32 / B-84 (FF_SHIPMENT_INCIDENTS + FF_ORDER_EXCEPTION_RULES, approved D-31): admin.shipments.manage opens
        // one exception per shipment, so each holder opens it on a shipment of its own.
        id: "ASHP-06 POST exception",
        holders: T_SHIP_MANAGE,
        admin: true,
        ok: 201,
        run: async (c, h) =>
          call(c, "POST", `${A}/shipments/${(h ? await shipment((await order(w, "in_transit")).id, "in_transit") : liveShp).publicId}/exceptions`, {
            type: "customs_hold",
            note: "Held at customs (fictional)",
          }),
      },
      {
        id: "ASHP-07 PATCH exception",
        holders: T_SHIP_MANAGE,
        admin: true,
        run: async (c, h) => {
          const x = h ? await withIncident() : sharedIncident;
          return call(c, "PATCH", `${A}/shipments/${x.shp.publicId}/exceptions/${x.exc.publicId}`, {
            status: "resolved",
            resolutionNote: "Released by customs (fictional)",
          });
        },
      },
    ];
    report("order and shipment operations", await runMatrix(ops, s), ops);
    // Refused writes changed nothing on the shared records.
    expect(await db.order.findUniqueOrThrow({ where: { id: processing.id } })).toMatchObject({
      status: "processing",
      onHoldFromStatus: null,
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: "pending_supplier_acceptance",
      deadlineExtendedAt: null,
      cancelledAt: null,
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: held.id } })).status).toBe("on_hold");
    expect((await db.flagHit.findUniqueOrThrow({ where: { id: sharedFlag.id } })).status).toBe(
      "open",
    );
    expect(await db.flagHit.count({ where: { orderId: processing.id } })).toBe(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: live.id } })).status).toBe(
      "in_transit",
    );
    expect(await db.shipment.findUniqueOrThrow({ where: { id: liveShp.id } })).toMatchObject({
      status: "in_transit",
      deliveryEvidenceFileIds: [],
      orderId: live.id,
      exceptionType: null,
    });
    expect((await db.document.findUniqueOrThrow({ where: { id: sharedLocked.id } })).locked).toBe(true);
    expect((await db.shipmentException.findUniqueOrThrow({ where: { id: sharedIncident.exc.id } })).status).toBe("open");

    // CRON-04/05: Authorization: Bearer CRON_SECRET only; a user or staff session (and a wrong secret) is 401.
    const failures: string[] = [];
    let checked = 0;
    for (const path of ["/api/cron/orders-auto-cancel", "/api/cron/orders-auto-confirm"]) {
      const url = `${path}?now=2001-02-01T00:00:00Z`;
      for (const actor of ACTORS) {
        const r = await call(s.ctx.get(actor)!, "GET", url);
        checked++;
        if (r.status !== 401) failures.push(`${path} as ${actor}: ${r.status}, expected 401`);
      }
      const wrong = await call(s.ctx.get("staff:super_admin")!, "GET", url, undefined, {
        authorization: "Bearer not-the-secret",
      });
      checked++;
      if (wrong.status !== 401)
        failures.push(`${path} with a wrong secret: ${wrong.status}, expected 401`);
    }
    totalChecks += checked;
    test.info().annotations.push({ type: "checks", description: `cron: ${checked}` });
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

// ---- 2. UPL-05 order files -----------------------------------------------------------------------------------------

test.describe("@WF-026 @WF-050 @WF-052 @WF-069 @WF-095 UPL-05 order files × every role and other companies", () => {
  test("@WF-026 @WF-050 @WF-052 @WF-069 @WF-095 order documents, shipment documents, delivery photos and order message files: 302 for both parties and every staff role; delivery evidence staff-only (admin.shipments.view); 404 for other companies", async () => {
    test.setTimeout(300_000);
    const w = await world();
    const s = await sessions(w);
    const other = await buyerCompany(token());
    const otherBuyer = await userCtx(other.owner.email);
    const otherSupplier = await userCtx(w.s2.members.owner.email);
    const o = await order(w, "delivered", { confirmed: true });
    const sh = await shipment(o.id, "delivered");
    const { f: orderDoc } = await document(
      { type: "order", id: o.id },
      w.s.members.sales.id,
      w.s.id,
    );
    const { f: shipDoc } = await document(
      { type: "shipment", id: sh.id },
      w.s.members.logistics.id,
      w.s.id,
    );
    const photo = await file("delivery_photo", w.buyer.owner.id, { kind: "buyer", id: w.buyer.id });
    await db.order.update({ where: { id: o.id }, data: { deliveryPhotoFileId: photo.id } });
    await attach(photo.id, "Order", o.id);
    const msgFile = await file("order_message_attachment", w.buyer.manager.id, {
      kind: "buyer",
      id: w.buyer.id,
    });
    const m = await db.message.create({
      data: {
        id: randomUUID(),
        threadType: "order",
        threadId: o.id,
        senderId: w.buyer.manager.id,
        body: `Matrix file ${w.t}`,
        attachmentFileIds: [msgFile.id],
      },
    });
    await attach(msgFile.id, "Message", m.id);
    // Evidence uploaded by an Operations member outside the actor set, so no actor reads it as its uploader.
    const uploader = await createUser({
      tag: `m4mx-evid-${w.t.slice(0, 6)}`,
      name: "Ops uploader (fictional)",
      staffRoles: ["operations"],
    });
    const evidence = await file("delivery_evidence", uploader.id, null);
    await db.shipment.update({
      where: { id: sh.id },
      data: { deliveryEvidenceFileIds: [evidence.id] },
    });
    await attach(evidence.id, "Shipment", sh.id);

    const parties = [...B_VIEW, ...S_ALL, ...T_ALL];
    const cases: { label: string; id: string; readers: Actor[] }[] = [
      { label: "order_document", id: orderDoc.id, readers: parties },
      { label: "shipment_document", id: shipDoc.id, readers: parties },
      { label: "delivery_photo", id: photo.id, readers: parties },
      { label: "order_message_attachment", id: msgFile.id, readers: parties },
      { label: "delivery_evidence", id: evidence.id, readers: T_SHIP_VIEW },
    ];
    const failures: string[] = [];
    let checked = 0;
    await Promise.all(
      ACTORS.map(async (actor) => {
        for (const c of cases) {
          const want = actor === "guest" ? 401 : c.readers.includes(actor) ? 302 : 404;
          const res = await call(s.ctx.get(actor)!, "GET", `/api/v1/uploads/${c.id}/content`);
          checked++;
          if (res.status !== want)
            failures.push(`UPL-05 ${c.label} as ${actor}: ${res.status}, expected ${want}`);
        }
      }),
    );
    for (const [who, ctx] of [
      ["buyer A owner (other company)", otherBuyer],
      ["supplier S2 owner (other company)", otherSupplier],
    ] as const) {
      for (const c of cases) {
        const res = await call(ctx, "GET", `/api/v1/uploads/${c.id}/content`);
        checked++;
        if (res.status !== 404)
          failures.push(`UPL-05 ${c.label} as ${who}: ${res.status}, expected 404`);
      }
    }
    totalChecks += checked;
    test.info().annotations.push({ type: "checks", description: `UPL-05 order files: ${checked}` });
    expect(checked).toBe(cases.length * (ACTORS.length + 2));
    expect(failures.sort(), failures.join("\n")).toEqual([]);
    // Each 302 wrote one upload.accessed row; the refusals wrote none.
    for (const c of cases) {
      expect(
        await db.auditLog.count({ where: { entityId: c.id, action: "upload.accessed" } }),
        c.label,
      ).toBe(c.readers.length);
    }
  });
});

// ---- 3. ownership (404) --------------------------------------------------------------------------------------------

test.describe("@WF-025 @WF-026 @WF-027 @WF-095 M4 cross-tenant (buyer)", () => {
  test("@WF-025 @WF-026 @WF-027 @WF-095 buyer A's Owner gets 404 on every read and write of buyer B's orders and shipments, never sees them listed and changes nothing", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const a = await buyerCompany(token());
    const ctx = await userCtx(a.owner.email);
    const s3 = await supplierCompany(token());
    const draft = await order(w, "draft", { supplierId: s3.id });
    const pending = await order(w, "pending_supplier_acceptance");
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    await payment(live.id);
    const noTrackOrder = await order(w, "shipped");
    const noTrack = await shipment(noTrackOrder.id, "picked_up", { tracking: null });
    const completed = await order(w, "completed", { productId: w.product.id, confirmed: true });
    const calls: Call[] = [
      ["ORD-02", "PATCH", `${B}/orders/${draft.publicId}`, { version: 1, incoterm: "CIF" }],
      ["ORD-03", "POST", `${B}/orders/${draft.publicId}/submit`, { version: 1 }],
      ["ORD-04", "DELETE", `${B}/orders/${draft.publicId}`],
      ["ORD-06", "GET", `${B}/orders/${live.publicId}`],
      [
        "ORD-07",
        "POST",
        `${B}/orders/${pending.publicId}/cancel`,
        { reason: "Our budget moved to next season" },
      ],
      ["ORD-08", "POST", `${B}/orders/${live.publicId}/confirm-delivery`, { condition: "good" }],
      ["ORD-09", "GET", `${B}/orders/${live.publicId}/messages`],
      ["ORD-10", "POST", `${B}/orders/${live.publicId}/messages`, { body: "Hijack" }],
      ["ORD-11", "GET", `${B}/orders/${live.publicId}/documents`],
      ["ORD-12", "GET", `${B}/orders/${live.publicId}/documents/archive`],
      ["ORD-13", "POST", `${B}/orders/${completed.publicId}/reorder`],
      ["BSHP-01", "GET", `${B}/shipments/${liveShp.publicId}`],
      ["BSHP-02", "POST", `${B}/shipments/${noTrack.publicId}/remind-supplier`],
    ];
    const failures: string[] = [];
    for (const [id, method, url, data] of calls) {
      const r = await call(ctx, method, url, data);
      if (r.status !== 404)
        failures.push(
          `${id} ${method} ${url}: ${r.status}${r.reason ? ` (${r.reason})` : ""}, expected 404`,
        );
      if (JSON.stringify(r.body ?? {}).includes(w.buyer.owner.email))
        failures.push(`${id}: leaks buyer B data`);
    }
    for (const [list, ids] of [
      [`${B}/orders`, [draft.publicId, pending.publicId, live.publicId, completed.publicId]],
      [`${B}/shipments`, [liveShp.publicId, noTrack.publicId]],
      [`${B}/dashboard`, [live.publicId, liveShp.publicId]],
    ] as const) {
      const body = JSON.stringify((await call(ctx, "GET", list)).body);
      for (const id of ids) if (body.includes(id)) failures.push(`${list} lists buyer B's ${id}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect(await db.order.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({
      status: "draft",
      version: 1,
      deletedAt: null,
      incoterm: "FOB",
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      "pending_supplier_acceptance",
    );
    expect(await db.order.findUniqueOrThrow({ where: { id: live.id } })).toMatchObject({
      status: "in_transit",
      deliveryConfirmedAt: null,
    });
    expect(await db.message.count({ where: { threadType: "order", threadId: live.id } })).toBe(0);
    expect(await db.order.count({ where: { buyerCompanyId: a.id } })).toBe(0);
  });
});

test.describe("@WF-045 @WF-049 @WF-050 @WF-051 @WF-052 M4 cross-tenant (supplier)", () => {
  test("@WF-045 @WF-049 @WF-050 @WF-051 @WF-052 another supplier's Owner gets 404 on every read and write of S's orders, shipments and inquiry (SINQ-08), never sees them listed and changes nothing", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const ctx = await userCtx(w.s2.members.owner.email);
    const s2Co = { kind: "supplier" as const, id: w.s2.id };
    const inq = await inquiry(w);
    const pending = await order(w, "pending_supplier_acceptance");
    const accepted = await order(w, "accepted");
    const processing = await order(w, "processing");
    const ready = await order(w, "ready_for_shipment");
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    const readyShpOrder = await order(w, "ready_for_shipment");
    const readyShp = await shipment(readyShpOrder.id, "ready");
    const delivered = await order(w, "delivered", { deliveredDaysAgo: 4 });
    const own = w.s2.members.owner.id;
    const calls: Call[] = [
      ["SINQ-08", "POST", `${S}/inquiries/${inq.publicId}/convert-to-order`, convertBody],
      ["SORD-02", "GET", `${S}/orders/${live.publicId}`],
      ["SORD-03", "POST", `${S}/orders/${pending.publicId}/accept`],
      [
        "SORD-04",
        "POST",
        `${S}/orders/${pending.publicId}/reject`,
        { reason: "We cannot meet the requested lead time" },
      ],
      [
        "SORD-05",
        "POST",
        `${S}/orders/${pending.publicId}/request-changes`,
        { message: "Hijack change request" },
      ],
      ["SORD-06", "POST", `${S}/orders/${accepted.publicId}/start-processing`],
      ["SORD-07", "POST", `${S}/orders/${processing.publicId}/progress-notes`, { note: "Hijack" }],
      [
        "SORD-08",
        "POST",
        `${S}/orders/${processing.publicId}/documents`,
        { uploadId: (await file("order_document", own, s2Co)).id, kind: "pi" },
      ],
      ["SORD-09", "POST", `${S}/orders/${processing.publicId}/mark-ready`],
      ["SORD-10", "POST", `${S}/orders/${delivered.publicId}/remind-buyer`],
      ["SORD-11", "GET", `${S}/orders/${live.publicId}/messages`],
      ["SORD-12", "POST", `${S}/orders/${live.publicId}/messages`, { body: "Hijack" }],
      [
        "SSHP-02",
        "POST",
        `${S}/orders/${ready.publicId}/shipments`,
        { method: "sea_fcl", carrier: "Maersk", pickupDate: isoDay(0) },
      ],
      ["SSHP-03", "GET", `${S}/shipments/${liveShp.publicId}`],
      [
        "SSHP-04",
        "PATCH",
        `${S}/shipments/${readyShp.publicId}`,
        { version: 1, trackingNumber: "HIJACK123" },
      ],
      [
        "SSHP-05",
        "POST",
        `${S}/shipments/${readyShp.publicId}/events`,
        { status: "picked_up", occurredAt: new Date().toISOString() },
      ],
      [
        "SSHP-06",
        "POST",
        `${S}/shipments/${liveShp.publicId}/delay`,
        { reason: "weather", newEta: isoDay(30) },
      ],
      [
        "SSHP-07",
        "POST",
        `${S}/shipments/${liveShp.publicId}/documents`,
        { uploadId: (await file("shipment_document", own, s2Co)).id, kind: "bl" },
      ],
    ];
    const failures: string[] = [];
    for (const [id, method, url, data] of calls) {
      const r = await call(ctx, method, url, data);
      if (r.status !== 404)
        failures.push(
          `${id} ${method} ${url}: ${r.status}${r.reason ? ` (${r.reason})` : ""}, expected 404`,
        );
    }
    for (const [list, ids] of [
      [`${S}/orders`, [pending.publicId, live.publicId, processing.publicId]],
      [`${S}/shipments`, [liveShp.publicId, readyShp.publicId]],
      [`${S}/inquiries`, [inq.publicId]],
    ] as const) {
      const body = JSON.stringify((await call(ctx, "GET", list)).body);
      for (const id of ids) if (body.includes(id)) failures.push(`${list} lists S's ${id}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("replied");
    expect(await db.order.count({ where: { supplierId: w.s2.id } })).toBe(0);
    expect(await db.order.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: "pending_supplier_acceptance",
      rejectReason: null,
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe(
      "accepted",
    );
    expect((await db.order.findUniqueOrThrow({ where: { id: processing.id } })).status).toBe(
      "processing",
    );
    expect(
      await db.document.count({ where: { ownerId: { in: [processing.id, liveShp.id] } } }),
    ).toBe(0);
    expect(await db.shipment.count({ where: { orderId: ready.id } })).toBe(0);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: readyShp.id } })).toMatchObject({
      status: "ready",
      version: 1,
    });
    expect(
      (await db.shipment.findUniqueOrThrow({ where: { id: readyShp.id } })).trackingNumber,
    ).not.toBe("HIJACK123");
    expect(await db.shipment.findUniqueOrThrow({ where: { id: liveShp.id } })).toMatchObject({
      delayed: false,
    });
    expect(await db.message.count({ where: { threadType: "order", threadId: live.id } })).toBe(0);
  });
});

// ---- 4. scope §7 named cases, suspended supplier, impersonation, staff 2FA ----------------------------------------

test.describe("@WF-095 @WF-050 @WF-052 @WF-070 @WF-069 scope §7 named permission cases", () => {
  test("@WF-095 @WF-050 @WF-052 @WF-070 @WF-069 viewer confirm 403, logistics accept 403, sales create shipment 403, verification / moderator on /admin/shipments 403, disputes hold 200 but force status 403; nothing moves on a refusal", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const refuse = async (ctx: APIRequestContext, method: Method, url: string, data?: unknown) => {
      const r = await call(ctx, method, url, data);
      expect(`${r.status} ${r.reason}`, `${method} ${url}`).toBe("403 missing_permission");
    };
    // Buyer Viewer confirm delivery (row 8).
    const transit = await order(w, "in_transit");
    await shipment(transit.id, "in_transit");
    await payment(transit.id);
    await refuse(
      await userCtx(w.buyer.viewer.email),
      "POST",
      `${B}/orders/${transit.publicId}/confirm-delivery`,
      { condition: "good" },
    );
    expect(await db.order.findUniqueOrThrow({ where: { id: transit.id } })).toMatchObject({
      status: "in_transit",
      deliveryConfirmedAt: null,
    });
    // Supplier Logistics accept (supplier.orders.decide).
    const pending = await order(w, "pending_supplier_acceptance");
    await refuse(
      await userCtx(w.s.members.logistics.email),
      "POST",
      `${S}/orders/${pending.publicId}/accept`,
    );
    expect((await db.order.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      "pending_supplier_acceptance",
    );
    expect(await db.payment.count({ where: { orderId: pending.id } })).toBe(0);
    // Supplier Sales create shipment (row 9: sales may mark ready but not ship).
    const ready = await order(w, "ready_for_shipment");
    await refuse(
      await userCtx(w.s.members.sales.email),
      "POST",
      `${S}/orders/${ready.publicId}/shipments`,
      { method: "sea_fcl", carrier: "Maersk", pickupDate: isoDay(0) },
    );
    expect(await db.shipment.count({ where: { orderId: ready.id } })).toBe(0);
    // Verification and Moderator on the shipment console (admin.shipments.view): list and detail 403.
    const shp = await shipment((await order(w, "in_transit")).id, "in_transit");
    for (const role of ["verification", "moderator"] as const) {
      const { ctx } = await staffCtx([role], `m4mx-n-${role.slice(0, 5)}-${w.t.slice(0, 6)}`);
      await refuse(ctx, "GET", `${A}/shipments`);
      await refuse(ctx, "GET", `${A}/shipments/${shp.publicId}`);
    }
    // Disputes: hold 200 (admin.orders.hold), force status 403 (admin.orders.intervene).
    const { ctx: disputes } = await staffCtx(["disputes"], `m4mx-n-disp-${w.t.slice(0, 6)}`);
    const proc = await order(w, "processing");
    const hold = await call(disputes, "POST", `${A}/orders/${proc.publicId}/hold`, {
      reason: "Dispute evidence under review",
    });
    expect(hold.status, JSON.stringify(hold.body)).toBe(200);
    expect(await db.order.findUniqueOrThrow({ where: { id: proc.id } })).toMatchObject({
      status: "on_hold",
      onHoldFromStatus: "processing",
    });
    const proc2 = await order(w, "processing");
    await refuse(disputes, "POST", `${A}/orders/${proc2.publicId}/force-status`, {
      toStatus: "ready_for_shipment",
      reason: "Should not be allowed",
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: proc2.id } })).status).toBe(
      "processing",
    );
  });
});

test.describe("@WF-049 @WF-050 @WF-051 @WF-052 @WF-045 suspended supplier company", () => {
  test("@WF-049 @WF-050 @WF-051 @WF-052 @WF-045 BR-SUP-04 with B-90 approved: a suspended company's Owner reads its orders and shipments, cannot accept a pending order (409 supplier_suspended), and every order from Accepted on continues; the inquiry write SINQ-08 is 403 supplier_suspended", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const ss = await supplierCompany(token(), { status: "suspended", roles: ["owner"] });
    const ctx = await userCtx(ss.members.owner.email);
    const pending = await order(w, "pending_supplier_acceptance", { supplierId: ss.id });
    const accepted = await order(w, "accepted", { supplierId: ss.id });
    const live = await order(w, "in_transit", { supplierId: ss.id });
    const liveShp = await shipment(live.id, "in_transit");
    const failures: string[] = [];
    for (const [id, url] of [
      ["SORD-01", `${S}/orders`],
      ["SORD-02", `${S}/orders/${live.publicId}`],
      ["SORD-11", `${S}/orders/${live.publicId}/messages`],
      ["SSHP-01", `${S}/shipments`],
      ["SSHP-03", `${S}/shipments/${liveShp.publicId}`],
    ]) {
      const r = await call(ctx, "GET", url!);
      if (r.status !== 200) failures.push(`${id} GET: ${r.status}, expected 200`);
    }
    // B-90 (FF_SUSPENDED_SUPPLIER_ORDERS, approved D-31): a Pending Supplier Acceptance order of a suspended supplier
    // cannot be accepted (409 supplier_suspended) and stays pending.
    const acc = await call(ctx, "POST", `${S}/orders/${pending.publicId}/accept`);
    if (acc.status !== 409 || acc.reason !== "supplier_suspended")
      failures.push(`SORD-03 accept: ${acc.status} ${acc.reason}, expected 409 supplier_suspended`);
    // Orders from Accepted onward continue (BR-SUP-04; FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS off).
    const steps: [string, Method, string, unknown?, number?][] = [
      ["SORD-06 start processing", "POST", `${S}/orders/${accepted.publicId}/start-processing`],
      ["SORD-09 mark ready", "POST", `${S}/orders/${accepted.publicId}/mark-ready`],
      [
        "SSHP-02 create shipment",
        "POST",
        `${S}/orders/${accepted.publicId}/shipments`,
        { method: "sea_fcl", carrier: "Maersk", pickupDate: isoDay(0) },
        201,
      ],
      [
        "SORD-12 message",
        "POST",
        `${S}/orders/${live.publicId}/messages`,
        { body: "Still shipping as agreed (fictional)" },
        201,
      ],
      [
        "SSHP-06 delay",
        "POST",
        `${S}/shipments/${liveShp.publicId}/delay`,
        { reason: "weather", newEta: isoDay(30) },
      ],
    ];
    for (const [id, method, url, data, ok] of steps) {
      const r = await call(ctx, method, url, data);
      if (r.status !== (ok ?? 200))
        failures.push(
          `${id}: ${r.status} ${r.reason ?? JSON.stringify(r.body)}, expected ${ok ?? 200}`,
        );
    }
    const inq = await inquiry(w, { supplierId: ss.id });
    const conv = await call(
      ctx,
      "POST",
      `${S}/inquiries/${inq.publicId}/convert-to-order`,
      convertBody,
    );
    if (conv.status !== 403 || conv.reason !== "supplier_suspended")
      failures.push(`SINQ-08: ${conv.status} ${conv.reason}, expected 403 supplier_suspended`);
    expect(failures, failures.join("\n")).toEqual([]);
    expect((await db.order.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe(
      "pending_supplier_acceptance",
    );
    expect(await db.shipment.count({ where: { orderId: pending.id } })).toBe(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe(
      "ready_for_shipment",
    );
    expect(await db.shipment.count({ where: { orderId: accepted.id } })).toBe(1);
    expect(await db.order.count({ where: { inquiryId: inq.id } })).toBe(0);
  });
});

test.describe("@WF-026 @WF-027 @WF-050 @WF-052 @WF-095 view-as is read-only on every M4 write", () => {
  test("@WF-026 @WF-027 @WF-050 @WF-052 @WF-095 support viewing as a buyer Owner and as a supplier Owner reads their orders and shipments; every M4 buyer and supplier write is 403 impersonation_read_only and nothing changes", async () => {
    test.setTimeout(240_000);
    const w = await world();
    const s3 = await supplierCompany(token());
    const draft = await order(w, "draft", { supplierId: s3.id });
    const pending = await order(w, "pending_supplier_acceptance");
    const accepted = await order(w, "accepted");
    const processing = await order(w, "processing");
    const ready = await order(w, "ready_for_shipment");
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    await payment(live.id);
    const readyShpOrder = await order(w, "ready_for_shipment");
    const readyShp = await shipment(readyShpOrder.id, "ready");
    const noTrackOrder = await order(w, "shipped");
    const noTrack = await shipment(noTrackOrder.id, "picked_up", { tracking: null });
    const delivered = await order(w, "delivered", { deliveredDaysAgo: 4 });
    const completed = await order(w, "completed", { productId: w.product.id, confirmed: true });
    const inq = await inquiry(w);
    const failures: string[] = [];

    const viewAs = async (targetUserId: string, workspaceKind: "buyer" | "supplier") => {
      const { ctx, user } = await staffCtx(
        ["support"],
        `m4mx-imp-${workspaceKind}-${w.t.slice(0, 6)}`,
      );
      const start = await call(ctx, "POST", `${A}/impersonation`, {
        targetUserId,
        workspaceKind,
        reason: `Fictional QA: M4 read-only boundaries ${w.t}`,
      });
      expect(start.status, JSON.stringify(start.body)).toBe(201);
      return { ctx, user };
    };
    const check = async (ctx: APIRequestContext, reads: [string, string][], writes: Call[]) => {
      for (const [id, url] of reads) {
        const r = await call(ctx, "GET", url);
        if (r.status !== 200)
          failures.push(`${id} GET ${url}: ${r.status}, expected 200 (reads as the target)`);
      }
      for (const [id, method, url, data] of writes) {
        const r = await call(ctx, method, url, data);
        if (r.status !== 403 || r.reason !== "impersonation_read_only")
          failures.push(
            `${id} ${method} ${url}: ${r.status} ${r.reason}, expected 403 impersonation_read_only`,
          );
      }
      expect((await call(ctx, "DELETE", `${A}/impersonation`)).status).toBe(204);
    };

    const buyerView = await viewAs(w.buyer.owner.id, "buyer");
    const photo = await file("delivery_photo", buyerView.user.id, {
      kind: "buyer",
      id: w.buyer.id,
    });
    await check(
      buyerView.ctx,
      [
        ["ORD-05", `${B}/orders`],
        ["ORD-06", `${B}/orders/${live.publicId}`],
        ["ORD-09", `${B}/orders/${live.publicId}/messages`],
        ["ORD-11", `${B}/orders/${live.publicId}/documents`],
        ["BDASH-01", `${B}/dashboard`],
        ["BSHP-03", `${B}/shipments`],
        ["BSHP-01", `${B}/shipments/${liveShp.publicId}`],
      ],
      [
        [
          "ORD-01",
          "POST",
          `${B}/orders`,
          { supplierId: w.s.publicId, lines: [{ productId: w.product.publicId, quantity: 600 }] },
        ],
        ["ORD-02", "PATCH", `${B}/orders/${draft.publicId}`, { version: 1, incoterm: "CIF" }],
        ["ORD-03", "POST", `${B}/orders/${draft.publicId}/submit`, { version: 1 }],
        ["ORD-04", "DELETE", `${B}/orders/${draft.publicId}`],
        [
          "ORD-07",
          "POST",
          `${B}/orders/${pending.publicId}/cancel`,
          { reason: "Our budget moved to next season" },
        ],
        [
          "ORD-08",
          "POST",
          `${B}/orders/${live.publicId}/confirm-delivery`,
          { condition: "good", photoUploadId: photo.id },
        ],
        ["ORD-10", "POST", `${B}/orders/${live.publicId}/messages`, { body: "As buyer" }],
        ["ORD-13", "POST", `${B}/orders/${completed.publicId}/reorder`],
        ["BSHP-02", "POST", `${B}/shipments/${noTrack.publicId}/remind-supplier`],
      ],
    );

    const supplierView = await viewAs(w.s.members.owner.id, "supplier");
    const sCo = { kind: "supplier" as const, id: w.s.id };
    await check(
      supplierView.ctx,
      [
        ["SINQ-13", `${S}/inquiries/assignees`],
        ["SORD-01", `${S}/orders`],
        ["SORD-02", `${S}/orders/${live.publicId}`],
        ["SORD-11", `${S}/orders/${live.publicId}/messages`],
        ["SSHP-01", `${S}/shipments`],
        ["SSHP-03", `${S}/shipments/${liveShp.publicId}`],
        ["CARR-01", "/api/v1/carriers"],
      ],
      [
        ["SINQ-08", "POST", `${S}/inquiries/${inq.publicId}/convert-to-order`, convertBody],
        ["SORD-03", "POST", `${S}/orders/${pending.publicId}/accept`],
        [
          "SORD-04",
          "POST",
          `${S}/orders/${pending.publicId}/reject`,
          { reason: "We cannot meet the requested lead time" },
        ],
        [
          "SORD-05",
          "POST",
          `${S}/orders/${pending.publicId}/request-changes`,
          { message: "As supplier, change request" },
        ],
        ["SORD-06", "POST", `${S}/orders/${accepted.publicId}/start-processing`],
        [
          "SORD-07",
          "POST",
          `${S}/orders/${processing.publicId}/progress-notes`,
          { note: "As supplier" },
        ],
        [
          "SORD-08",
          "POST",
          `${S}/orders/${processing.publicId}/documents`,
          { uploadId: (await file("order_document", supplierView.user.id, sCo)).id, kind: "pi" },
        ],
        ["SORD-09", "POST", `${S}/orders/${processing.publicId}/mark-ready`],
        ["SORD-10", "POST", `${S}/orders/${delivered.publicId}/remind-buyer`],
        ["SORD-12", "POST", `${S}/orders/${live.publicId}/messages`, { body: "As supplier" }],
        [
          "SSHP-02",
          "POST",
          `${S}/orders/${ready.publicId}/shipments`,
          { method: "sea_fcl", carrier: "Maersk", pickupDate: isoDay(0) },
        ],
        [
          "SSHP-04",
          "PATCH",
          `${S}/shipments/${readyShp.publicId}`,
          { version: 1, trackingNumber: "ASSUPPLIER1" },
        ],
        [
          "SSHP-05",
          "POST",
          `${S}/shipments/${readyShp.publicId}/events`,
          { status: "picked_up", occurredAt: new Date().toISOString() },
        ],
        [
          "SSHP-06",
          "POST",
          `${S}/shipments/${liveShp.publicId}/delay`,
          { reason: "weather", newEta: isoDay(30) },
        ],
        [
          "SSHP-07",
          "POST",
          `${S}/shipments/${liveShp.publicId}/documents`,
          { uploadId: (await file("shipment_document", supplierView.user.id, sCo)).id, kind: "bl" },
        ],
      ],
    );
    expect(failures, failures.join("\n")).toEqual([]);

    // Nothing changed for either party.
    expect(await db.order.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({
      status: "draft",
      version: 1,
      deletedAt: null,
      incoterm: "FOB",
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: "pending_supplier_acceptance",
      rejectReason: null,
      cancelledAt: null,
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe(
      "accepted",
    );
    expect((await db.order.findUniqueOrThrow({ where: { id: processing.id } })).status).toBe(
      "processing",
    );
    expect(await db.order.findUniqueOrThrow({ where: { id: live.id } })).toMatchObject({
      status: "in_transit",
      deliveryConfirmedAt: null,
    });
    expect(
      await db.order.count({
        where: { buyerCompanyId: w.buyer.id, supplierId: w.s.id, status: "draft" },
      }),
    ).toBe(0);
    expect(await db.order.count({ where: { reorderedFromId: completed.id } })).toBe(0);
    expect(await db.order.count({ where: { inquiryId: inq.id } })).toBe(0);
    expect(await db.shipment.count({ where: { orderId: ready.id } })).toBe(0);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: readyShp.id } })).toMatchObject({
      status: "ready",
      version: 1,
    });
    expect(await db.shipment.findUniqueOrThrow({ where: { id: liveShp.id } })).toMatchObject({
      delayed: false,
    });
    expect(await db.message.count({ where: { threadType: "order", threadId: live.id } })).toBe(0);
    expect(
      await db.document.count({ where: { ownerId: { in: [processing.id, liveShp.id] } } }),
    ).toBe(0);
  });
});

test.describe("@WF-068 @WF-069 @WF-070 @WF-098 staff without 2FA", () => {
  test("@WF-068 @WF-069 @WF-070 @WF-098 a password-only Super Admin session is refused every M4 console API with two_factor_required (AORD-09/12 and ASHP-06/07 included since D-31)", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const { ctx, user } = await staffCtx(["super_admin"], `m4mx-no2fa-${w.t.slice(0, 6)}`, false);
    const live = await order(w, "in_transit");
    const liveShp = await shipment(live.id, "in_transit");
    const processing = await order(w, "processing");
    const pending = await order(w, "pending_supplier_acceptance");
    const held = await order(w, "on_hold", { onHoldFrom: "processing" });
    const flag = await orderFlag(processing.id, w.buyer.owner.id);
    const evidence = await file("delivery_evidence", user.id, null);
    const refused: Call[] = [
      ["AORD-01", "GET", `${A}/orders`],
      ["AORD-02", "GET", `${A}/orders/${live.publicId}`],
      ["AORD-03", "GET", `${A}/orders/lifecycle`],
      [
        "AORD-04",
        "POST",
        `${A}/orders/${processing.publicId}/force-status`,
        { toStatus: "ready_for_shipment", reason: "No 2FA attempt" },
      ],
      [
        "AORD-05",
        "POST",
        `${A}/orders/${pending.publicId}/extend-deadline`,
        { newDeadline: new Date(Date.now() + 7 * DAY).toISOString(), reason: "No 2FA attempt" },
      ],
      ["AORD-06", "POST", `${A}/orders/${processing.publicId}/hold`, { reason: "No 2FA attempt" }],
      [
        "AORD-07",
        "POST",
        `${A}/orders/${held.publicId}/release-hold`,
        { reason: "No 2FA attempt" },
      ],
      ["AORD-08", "POST", `${A}/orders/${pending.publicId}/cancel`, { reason: "No 2FA attempt" }],
      [
        "AORD-10",
        "POST",
        `${A}/orders/${processing.publicId}/flags`,
        { type: "document_missing", note: "No 2FA attempt" },
      ],
      ["AORD-11", "POST", `${A}/orders/${live.publicId}/notes`, { body: "No 2FA note" }],
      ["AORD-13", "POST", `${A}/orders/${processing.publicId}/flags/${flag.id}/clear`, {}],
      ["ASHP-01", "GET", `${A}/shipments`],
      ["ASHP-02", "GET", `${A}/shipments/${liveShp.publicId}`],
      ["ASHP-03", "POST", `${A}/shipments/${liveShp.publicId}/nudge`, { target: "supplier" }],
      ["ASHP-04", "POST", `${A}/shipments/${liveShp.publicId}/notes`, { body: "No 2FA note" }],
      [
        "ASHP-05",
        "POST",
        `${A}/shipments/${liveShp.publicId}/mark-delivered`,
        { evidenceUploadIds: [evidence.id], reason: "No 2FA attempt" },
      ],
      // Served since D-31 (B-85, B-86, B-32 / B-84): refused like every other console call.
      [
        "AORD-09",
        "POST",
        `${A}/orders/${processing.publicId}/unlock-documents`,
        { documentId: randomUUID(), reason: "No 2FA attempt" },
      ],
      [
        "AORD-12",
        "POST",
        `${A}/orders/${live.publicId}/shipments/${liveShp.publicId}/reassign`,
        { targetOrderId: processing.publicId, reason: "No 2FA attempt" },
      ],
      [
        "ASHP-06",
        "POST",
        `${A}/shipments/${liveShp.publicId}/exceptions`,
        { type: "lost", note: "No 2FA attempt" },
      ],
      [
        "ASHP-07",
        "PATCH",
        `${A}/shipments/${liveShp.publicId}/exceptions/EXC-1001`,
        { status: "resolved" },
      ],
    ];
    const failures: string[] = [];
    for (const [id, method, url, data] of refused) {
      const r = await call(ctx, method, url, data);
      if (r.status !== 403 || r.reason !== "two_factor_required")
        failures.push(
          `${id} ${method} ${url}: ${r.status} ${r.reason}, expected 403 two_factor_required`,
        );
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect(await db.order.findUniqueOrThrow({ where: { id: processing.id } })).toMatchObject({
      status: "processing",
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: "pending_supplier_acceptance",
      deadlineExtendedAt: null,
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: held.id } })).status).toBe("on_hold");
    expect((await db.flagHit.findUniqueOrThrow({ where: { id: flag.id } })).status).toBe("open");
    expect(await db.shipment.findUniqueOrThrow({ where: { id: liveShp.id } })).toMatchObject({
      status: "in_transit",
      deliveryEvidenceFileIds: [],
      orderId: live.id,
      exceptionType: null,
    });
  });
});

test.afterAll(() => {
  if (totalChecks > 0) console.log(`M4 permission matrix: ${totalChecks} checks in this worker`);
});
