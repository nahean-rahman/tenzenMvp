// T4-10 (ADR-010 item 9; ADR-009 item 3 as amended by T4-07): the order access module against the real database and,
// for files, the real UPL-05 route. No M4 HTTP route exists yet (T4-16 onwards), so the scope §7 role × endpoint
// matrix runs through the module functions with real session contexts (resolveSession from a signed-in cookie jar):
// - order / shipment / document / order message readers per role and side; other companies → null (404);
// - D6: a buyer's cart Draft is hidden from the supplier; a Convert-to-order Draft (D7) is not;
// - BR-FIN-11 masking of payment amounts (order totals untouched); D5 buyer identity on the order surface and absent
//   on SQT-03 (quotation surfaces stay anonymous);
// - BR-IMP-02: a "view as" overlay reads as the viewed user, and every order write is 403 `impersonation_read_only`;
// - BR-SUP-04 with B-25 / B-90 off (and on);
// - UPL-05 for the five order purposes: cross-company 404s for documents, shipment documents, delivery photos, order
//   message files and delivery evidence (staff-only), purpose ↔ type binding, audit `via`. Closes security L-3 for
//   the M4 purposes once green.
// Fixtures carry a random token and every test builds its own rows, so the file is order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { orderBuyerInfoSchema, orderPaymentSchema, type MembershipRole, type StaffRole } from "@tenzen/shared";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { GET as supplierQuotation } from "../../apps/web/src/app/api/v1/supplier/quotations/[quotationId]/route";
import { getFlags, resetFlagCache } from "../../apps/web/src/server/flags";
import { ApiError } from "../../apps/web/src/server/http/errors";
import { resolveSession, type SessionContext } from "../../apps/web/src/server/session";
import {
  assertOrderWriteAllowed,
  assertSupplierOrderWriteAllowed,
  buyerOrdersWhere,
  embeddedShipmentReadVia,
  mayViewOrderPaymentAmounts,
  orderAccessSelect,
  orderBuyerIdentity,
  orderDocumentReadVia,
  orderMessageReadVia,
  orderPaymentDto,
  orderPaymentSelect,
  orderReadVia,
  shipmentReadVia,
  staffOrdersWhere,
  supplierOrderWriteAllowed,
  supplierOrdersWhere,
} from "../../apps/web/src/server/services/order-access";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
type Member = { id: string; jar: Jar };
type Via = "owner" | "company" | "entity" | "staff";
type Company = { kind: "buyer" | "supplier"; id: string } | null;
const SUPPLIER_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;
const BUYER_ROLES = ["owner", "manager", "viewer"] as const;
const STAFF = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"] as const;

async function supplierCo(status: "active" | "suspended" = "active") {
  const tag = token();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Orders ${tag} Ltd (fictional)`,
      brandName: `Orders ${tag}`,
      slug: `orders-${tag}`,
      companyType: "manufacturer",
      status,
      verificationLevel: "verified",
    },
  });
}
async function supplierMember(companyId: string, role: MembershipRole): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`oa-${role}-${RUN.slice(0, 5)}`), name: `Supplier ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, jar };
}

// ---- world ----------------------------------------------------------------------------------------------------------
let buyerA: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerB: Awaited<ReturnType<typeof makeBuyerCompany>>;
const a = {} as Record<(typeof BUYER_ROLES)[number], Member & { email: string }>;
let bOwner: Member;
let S: Awaited<ReturnType<typeof supplierCo>>;
let S2: Awaited<ReturnType<typeof supplierCo>>;
const s = {} as Record<(typeof SUPPLIER_ROLES)[number], Member>;
let s2Owner: Member;
const staff = {} as Record<StaffRole, Member>;

beforeAll(async () => {
  buyerA = await makeBuyerCompany(RUN);
  buyerB = await makeBuyerCompany(token());
  for (const role of BUYER_ROLES) a[role] = await buyerMemberOf(buyerA.id, role, `oa-a-${role}-${RUN.slice(0, 5)}`);
  bOwner = await buyerMemberOf(buyerB.id, "owner", `oa-b-own-${RUN.slice(0, 5)}`);
  [S, S2] = [await supplierCo(), await supplierCo()];
  for (const role of SUPPLIER_ROLES) s[role] = await supplierMember(S.id, role);
  s2Owner = await supplierMember(S2.id, "owner");
  for (const role of STAFF) staff[role] = await staffWith2fa([role], `oa-${role}-${RUN.slice(0, 5)}`);
});

const ctxOf = async (jar: Jar): Promise<SessionContext> => {
  const r = await resolveSession(new Headers({ cookie: jar.header() }));
  if (!r.ctx) throw new Error("no session");
  return r.ctx;
};

// ---- fixtures -------------------------------------------------------------------------------------------------------
async function order(o: { supplierId?: string; status?: string; inquiryId?: string | null; quotationId?: string | null; placedBy?: string | null; confirmed?: boolean } = {}) {
  const status = o.status ?? "processing";
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyerA.id,
      supplierId: o.supplierId ?? S.id,
      createdById: a.owner.id,
      placedByUserId: o.placedBy ?? null,
      inquiryId: o.inquiryId ?? null,
      quotationId: o.quotationId ?? null,
      status: status as never,
      subtotalMinor: 1_000_000n,
      shippingCostMinor: 50_000n,
      totalMinor: 1_050_000n,
      currency: "USD",
      ...(o.confirmed ? { deliveredAt: new Date(), deliveryConfirmedAt: new Date(), deliveryCondition: "good" as never } : {}),
    },
  });
}
async function file(purpose: string, ownerId: string, company: Company) {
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
      originalName: `file-${RUN}.pdf`,
      purpose,
      status: "ready",
      ownerId,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
    },
  });
}
const attach = (fileId: string, type: string, entityId: string) =>
  db.fileObject.update({ where: { id: fileId }, data: { status: "attached", attachedType: type, attachedId: entityId } });
const shipment = (orderId: string) =>
  db.shipment.create({ data: { id: randomUUID(), orderId, method: "sea_fcl", status: "ready" } });

async function documentWithFile(owner: { type: "order" | "shipment"; id: string }, uploader: Member, company: Company, purpose = owner.type === "order" ? "order_document" : "shipment_document") {
  const f = await file(purpose, uploader.id, company);
  const d = await db.document.create({
    data: {
      id: randomUUID(),
      ownerType: owner.type,
      ownerId: owner.id,
      kind: owner.type === "order" ? "pi" : "bl",
      fileObjectId: f.id,
      fileName: f.originalName,
      sizeBytes: 2048,
      uploadedById: uploader.id,
    },
  });
  await attach(f.id, "Document", d.id);
  return { d, f };
}
async function messageWithFile(orderId: string, sender: Member, company: Company, o: { internal?: boolean; threadType?: "order" | "inquiry"; purpose?: string } = {}) {
  const f = await file(o.purpose ?? "order_message_attachment", sender.id, company);
  const m = await db.message.create({
    data: {
      id: randomUUID(),
      threadType: o.threadType ?? "order",
      threadId: orderId,
      senderId: sender.id,
      body: `File ${RUN}`,
      isInternal: o.internal ?? false,
      attachmentFileIds: [f.id],
    },
  });
  await attach(f.id, "Message", m.id);
  return { m, f };
}
async function photoOrder() {
  const o = await order({ status: "delivered", confirmed: true });
  const f = await file("delivery_photo", a.owner.id, { kind: "buyer", id: buyerA.id });
  await db.order.update({ where: { id: o.id }, data: { deliveryPhotoFileId: f.id } });
  await attach(f.id, "Order", o.id);
  return { o, f };
}
async function evidenceShipment() {
  const o = await order({ status: "delivered" });
  const sh = await shipment(o.id);
  const f = await file("delivery_evidence", staff.operations.id, null);
  await db.shipment.update({ where: { id: sh.id }, data: { deliveryEvidenceFileIds: [f.id] } });
  await attach(f.id, "Shipment", sh.id);
  return { o, sh, f };
}

// ---- UPL-05 assertions ------------------------------------------------------------------------------------------------
const read = (jar: Jar, id: string) => call(content, `/api/v1/uploads/${id}/content`, { jar, params: { uploadId: id } });
const accessRows = (id: string) => db.auditLog.findMany({ where: { entityId: id, action: "upload.accessed" }, orderBy: { createdAt: "asc" } });
async function expect302(m: Member, id: string, via: Via, label = "") {
  const before = (await accessRows(id)).length;
  const res = await read(m.jar, id);
  expect(res.status, `${label} expected 302`).toBe(302);
  expect(res.headers.get("Location"), label).toBeTruthy();
  expect(res.headers.get("Cache-Control"), label).toBe("private, no-store");
  expect(res.headers.get("Referrer-Policy"), label).toBe("no-referrer");
  const rows = await accessRows(id);
  expect(rows.length, `${label} one audit row`).toBe(before + 1);
  const f = await db.fileObject.findUniqueOrThrow({ where: { id } });
  expect(rows[rows.length - 1]!.metadata, label).toMatchObject({ via, attachedType: f.attachedType, purpose: f.purpose });
  return rows[rows.length - 1]!;
}
async function expect404(m: Member, id: string, label = "") {
  const before = (await accessRows(id)).length;
  const res = await read(m.jar, id);
  expect(res.status, `${label} expected 404`).toBe(404);
  expect(res.headers.get("Location"), label).toBeNull();
  expect((await accessRows(id)).length, `${label} no audit row`).toBe(before);
}

// ---- Role × scope matrix (scope §7) through the module -----------------------------------------------------------------
describe("ADR-010 item 9: role × order / shipment / document / message readers (scope §7)", () => {
  it("orders: every buyer role of A and supplier role of S; all seven staff roles; buyer B and supplier S2 → null (404)", async () => {
    const o = await order({ status: "processing" });
    for (const role of BUYER_ROLES) expect(orderReadVia(await ctxOf(a[role].jar), o), `buyer ${role}`).toBe("buyer");
    for (const role of SUPPLIER_ROLES) expect(orderReadVia(await ctxOf(s[role].jar), o), `supplier ${role}`).toBe("supplier");
    for (const role of STAFF) expect(orderReadVia(await ctxOf(staff[role].jar), o), `staff ${role}`).toBe("staff");
    expect(orderReadVia(await ctxOf(bOwner.jar), o), "buyer B").toBeNull();
    expect(orderReadVia(await ctxOf(s2Owner.jar), o), "supplier S2").toBeNull();
  });

  it("shipments: standalone needs the shipment view key (verification / moderator → null); embedded follows the order; other companies null", async () => {
    const o = await order({ status: "ready_for_shipment" });
    await shipment(o.id);
    for (const role of BUYER_ROLES) expect(shipmentReadVia(await ctxOf(a[role].jar), o), `buyer ${role}`).toBe("buyer");
    for (const role of SUPPLIER_ROLES) expect(shipmentReadVia(await ctxOf(s[role].jar), o), `supplier ${role}`).toBe("supplier");
    const shipView: Record<string, boolean> = { super_admin: true, operations: true, finance: true, disputes: true, support: true, verification: false, moderator: false };
    for (const role of STAFF) {
      const ctx = await ctxOf(staff[role].jar);
      expect(shipmentReadVia(ctx, o) !== null, `staff ${role}`).toBe(shipView[role]);
      expect(embeddedShipmentReadVia(ctx, o), `staff ${role} embedded`).toBe("staff");
    }
    expect(shipmentReadVia(await ctxOf(bOwner.jar), o), "buyer B").toBeNull();
    expect(shipmentReadVia(await ctxOf(s2Owner.jar), o), "supplier S2").toBeNull();
  });

  it("documents (order and shipment owners) and order messages: readers of the order; other companies null", async () => {
    const o = await order({ status: "shipped" });
    const sh = await shipment(o.id);
    const { d: od } = await documentWithFile({ type: "order", id: o.id }, s.sales, { kind: "supplier", id: S.id });
    const { d: sd } = await documentWithFile({ type: "shipment", id: sh.id }, s.logistics, { kind: "supplier", id: S.id });
    const { m } = await messageWithFile(o.id, a.owner, { kind: "buyer", id: buyerA.id });
    const full = await db.order.findUniqueOrThrow({ where: { id: o.id }, select: orderAccessSelect });
    const cases: [Member, string | null][] = [
      [a.viewer, "buyer"],
      [s.logistics, "supplier"],
      [s.finance, "supplier"],
      [staff.support, "staff"],
      [staff.verification, "staff"],
      [bOwner, null],
      [s2Owner, null],
    ];
    for (const [who, via] of cases) {
      const ctx = await ctxOf(who.jar);
      expect(await orderDocumentReadVia(db, ctx, od), `order doc ${via}`).toBe(via);
      expect(await orderDocumentReadVia(db, ctx, sd), `shipment doc ${via}`).toBe(via);
      expect(orderMessageReadVia(ctx, full, m), `message ${via}`).toBe(via);
    }
    await db.document.update({ where: { id: od.id }, data: { deletedAt: new Date() } });
    expect(await orderDocumentReadVia(db, await ctxOf(a.viewer.jar), { ...od, deletedAt: new Date() }), "deleted doc").toBeNull();
  });

  it("D6: a buyer's cart Draft is hidden from the supplier (read and list); a Convert-to-order Draft (D7) is the supplier's too; soft-deleted Drafts are nobody's", async () => {
    const SC = await supplierCo();
    const owner = await supplierMember(SC.id, "owner");
    const cart = await order({ supplierId: SC.id, status: "draft" });
    expect(orderReadVia(await ctxOf(a.viewer.jar), cart)).toBe("buyer");
    expect(orderReadVia(await ctxOf(owner.jar), cart)).toBeNull();
    const inq = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: buyerA.id, supplierId: SC.id, createdById: a.owner.id, quantity: 100, unit: "pcs", status: "replied" },
    });
    const converted = await order({ supplierId: SC.id, status: "draft", inquiryId: inq.id });
    expect(orderReadVia(await ctxOf(owner.jar), converted)).toBe("supplier");
    const placed = await order({ supplierId: SC.id, status: "pending_supplier_acceptance" });
    // R-3 (CTO ruling, T4-43): staff never read a buyer's cart Draft (order, standalone shipment path, staff list);
    // a converted Draft stays visible to staff.
    for (const role of STAFF) {
      const ctx = await ctxOf(staff[role].jar);
      expect(orderReadVia(ctx, cart), `staff ${role} cart`).toBeNull();
      expect(shipmentReadVia(ctx, cart), `staff ${role} cart shipment path`).toBeNull();
      expect(orderReadVia(ctx, converted), `staff ${role} converted`).toBe("staff");
    }
    const staffList = (await db.order.findMany({ where: { ...staffOrdersWhere(), supplierId: SC.id }, select: { id: true } })).map((r) => r.id);
    expect(staffList.sort()).toEqual([converted.id, placed.id].sort());

    const supplierList = (await db.order.findMany({ where: supplierOrdersWhere(SC.id), select: { id: true } })).map((r) => r.id);
    expect(supplierList.sort()).toEqual([converted.id, placed.id].sort());
    const buyerList = (await db.order.findMany({ where: { ...buyerOrdersWhere(buyerA.id), supplierId: SC.id }, select: { id: true } })).map((r) => r.id);
    expect(buyerList.sort()).toEqual([cart.id, converted.id, placed.id].sort());

    await db.order.update({ where: { id: cart.id }, data: { deletedAt: new Date() } });
    const gone = await db.order.findUniqueOrThrow({ where: { id: cart.id } });
    expect(orderReadVia(await ctxOf(a.owner.jar), gone)).toBeNull();
    expect(orderReadVia(await ctxOf(staff.super_admin.jar), gone)).toBeNull();
    expect(await db.order.count({ where: { id: cart.id, ...buyerOrdersWhere(buyerA.id) } })).toBe(0);
    expect(await db.order.count({ where: { id: cart.id, ...staffOrdersWhere() } })).toBe(0);
  });
});

// ---- Masking (BR-FIN-11/12, B-28) -----------------------------------------------------------------------------------------
describe("BR-FIN-11 masked payment amounts; order totals stay visible", () => {
  it("payment amounts per role: null + masked for supplier sales / logistics / viewer and staff without admin.finance.amounts.view", async () => {
    const o = await order({ status: "accepted" });
    await db.payment.create({ data: { id: randomUUID(), orderId: o.id, amountMinor: 1_050_000n, currency: "USD", status: "awaiting" } });
    const p = await db.payment.findFirstOrThrow({ where: { orderId: o.id }, select: orderPaymentSelect });
    const expected: [Member, boolean, string][] = [
      [s.owner, true, "supplier owner"],
      [s.manager, true, "supplier manager"],
      [s.finance, true, "supplier finance"],
      [s.sales, false, "supplier sales"],
      [s.logistics, false, "supplier logistics"],
      [s.viewer, false, "supplier viewer"],
      [a.viewer, true, "buyer viewer"],
      [staff.super_admin, true, "super_admin"],
      [staff.finance, true, "staff finance"],
      [staff.disputes, true, "disputes"],
      [staff.operations, false, "operations"],
      [staff.support, false, "support"],
      [staff.verification, false, "verification"],
      [staff.moderator, false, "moderator"],
    ];
    for (const [who, sees, label] of expected) {
      const ctx = await ctxOf(who.jar);
      expect(orderReadVia(ctx, o), `${label} reads the order`).not.toBeNull();
      expect(mayViewOrderPaymentAmounts(ctx, o), label).toBe(sees);
      const dto = orderPaymentDto(ctx, o, p);
      expect(orderPaymentSchema.parse(dto), label).toBeTruthy();
      expect(dto.status, `${label} status visible`).toBe("awaiting");
      if (sees) expect(dto, label).toMatchObject({ amount: { amountMinor: 1_050_000, currency: "USD" }, masked: false });
      else {
        expect(dto, label).toMatchObject({ amount: null, receivedAmount: null, masked: true });
        expect(JSON.stringify(dto), `${label} value never sent`).not.toContain("1050000");
      }
    }
    // Order totals are not payment-record amounts: the module never masks them (B-28); the row read is unchanged.
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).totalMinor).toBe(1_050_000n);
  });
});

// ---- D5 buyer identity --------------------------------------------------------------------------------------------------
describe("D5 buyer identity: on the order surface, never on SQT-03", () => {
  it("the supplier of an RFQ order gets the buyer company and contact; SQT-03 of the same quotation stays anonymous", async () => {
    const rfq = await db.rfq.create({
      data: {
        id: randomUUID(),
        buyerCompanyId: buyerA.id,
        createdById: a.owner.id,
        title: `Jute bags ${token()} (fictional)`,
        description: "x",
        quantity: 1000,
        unit: "pcs",
        deadline: new Date(Date.now() + 30 * 86_400_000),
        status: "awarded",
        visibility: "all_verified",
        publishedAt: new Date(),
      },
    });
    const q = await db.quotation.create({
      data: {
        id: randomUUID(),
        supplierId: S.id,
        buyerCompanyId: buyerA.id,
        rfqId: rfq.id,
        quantity: 1000,
        unit: "pcs",
        unitPriceMinor: 1000n,
        totalMinor: 1_000_000n,
        currency: "USD",
        validUntil: new Date("2099-12-31"),
        status: "accepted",
        submittedAt: new Date(),
      },
    });
    const o = await order({ status: "accepted", quotationId: q.id, placedBy: a.manager.id });

    const ctx = await ctxOf(s.sales.jar);
    const via = orderReadVia(ctx, o);
    expect(via).toBe("supplier");
    const info = await orderBuyerIdentity(db, via!, o);
    expect(orderBuyerInfoSchema.parse(info)).toBeTruthy();
    expect(info).toMatchObject({
      company: { id: buyerA.publicId, name: buyerA.name, country: "DE", businessType: "importer" },
      contact: { name: (await db.user.findUniqueOrThrow({ where: { id: a.manager.id } })).name, email: a.manager.email },
    });

    const res = await call(supplierQuotation, `/api/v1/supplier/quotations/${q.publicId}`, { jar: s.sales.jar, params: { quotationId: q.publicId } });
    expect(res.status).toBe(200);
    const text = JSON.stringify(await json(res));
    const managerName = (await db.user.findUniqueOrThrow({ where: { id: a.manager.id } })).name!;
    for (const secret of [buyerA.name, buyerA.contactName!, buyerA.contactEmail!, a.manager.email, a.owner.email, managerName]) {
      expect(text, `SQT-03 must not carry ${secret}`).not.toContain(secret);
    }
  });

  it("contact comes only from placed_by_user_id (contract SORD-02, CTO ruling T4-03): null for a former member and on a Convert-to-order Draft until the buyer submits", async () => {
    const leaver = await createUser({ email: uniqueEmail(`oa-left-${RUN.slice(0, 5)}`), name: "Former Buyer" });
    const o = await order({ status: "accepted", placedBy: leaver.id });
    // The creator being a current member does not fill in the contact, nor does the company contact block.
    const lone = { ...o, createdById: a.owner.id };
    const info = await orderBuyerIdentity(db, "supplier", lone);
    expect(info?.company.id).toBe(buyerA.publicId);
    expect(info?.contact).toBeNull();

    const SC = await supplierCo();
    const sOwner = await supplierMember(SC.id, "owner");
    const inq = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: buyerA.id, supplierId: SC.id, createdById: a.viewer.id, quantity: 10, unit: "pcs", status: "replied" },
    });
    const draft = await db.order.create({
      data: { id: randomUUID(), buyerCompanyId: buyerA.id, supplierId: SC.id, createdById: sOwner.id, inquiryId: inq.id, status: "draft", subtotalMinor: 10n, totalMinor: 10n },
    });
    const via = orderReadVia(await ctxOf(sOwner.jar), draft);
    expect(via).toBe("supplier");
    // D7: the inquiry's sender is not the contact; the company is named, the contact stays null until submit.
    const draftInfo = await orderBuyerIdentity(db, via!, draft);
    expect(draftInfo?.company.name).toBe(buyerA.name);
    expect(draftInfo?.contact).toBeNull();
    // Once the buyer submits (ORD-03 sets placed_by_user_id), the submitter is the contact.
    const viewerName = (await db.user.findUniqueOrThrow({ where: { id: a.viewer.id } })).name;
    expect((await orderBuyerIdentity(db, via!, { ...draft, placedByUserId: a.viewer.id }))?.contact).toMatchObject({ name: viewerName, email: a.viewer.email });
  });
});

// ---- Impersonation and suspended supplier -------------------------------------------------------------------------------
describe("BR-IMP-02 impersonation and BR-SUP-04 suspended supplier", () => {
  it("\"view as\" a supplier sales member: reads as that member (masked amounts), every order write is 403 impersonation_read_only", async () => {
    const o = await order({ status: "processing" });
    const admin = await staffWith2fa(["super_admin"], `oa-imp-${token().slice(0, 5)}`);
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: admin.jar, body: { targetUserId: s.sales.id, reason: `Fictional case ${RUN}` } });
    expect(started.status).toBe(201);
    const ctx = await ctxOf(admin.jar);
    expect(ctx.impersonation).toBeTruthy();
    expect(orderReadVia(ctx, o)).toBe("supplier");
    expect(mayViewOrderPaymentAmounts(ctx, o)).toBe(false);
    expect(orderReadVia(ctx, { ...o, supplierId: S2.id })).toBeNull();

    const supplierStatus = "active";
    for (const write of [
      () => assertOrderWriteAllowed(ctx),
      () => assertSupplierOrderWriteAllowed(ctx, { status: o.status, supplierStatus }, {}, "write"),
      () => assertSupplierOrderWriteAllowed(ctx, { status: "pending_supplier_acceptance", supplierStatus }, {}, "accept"),
    ]) {
      let err: unknown;
      try {
        write();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(403);
      expect((err as ApiError).details?.reason).toBe("impersonation_read_only");
    }
    // The staff member's own context (no overlay) may write.
    expect(() => assertOrderWriteAllowed(ctx.impersonation!.staff)).not.toThrow();
  });

  it("suspended supplier, B-90 approved (D-31, flag on): accept 409, later orders continue; B-90 off (production): every write continues, accept included; B-25 approved (flag on): limited access from Accepted only", async () => {
    const SX = await supplierCo("suspended");
    const sxOwner = await supplierMember(SX.id, "owner");
    const pending = await order({ supplierId: SX.id, status: "pending_supplier_acceptance" });
    const ctx = await ctxOf(sxOwner.jar);
    expect(orderReadVia(ctx, pending)).toBe("supplier");
    const supplierStatus = (await db.supplierCompany.findUniqueOrThrow({ where: { id: SX.id } })).status;
    expect(supplierStatus).toBe("suspended");

    // FF_SUSPENDED_SUPPLIER_ORDERS (B-90) and FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS (B-25) are approved (D-31): on by
    // default outside production.
    const flags = await getFlags();
    expect(flags.FF_SUSPENDED_SUPPLIER_ORDERS).toBe(true);
    expect(flags.FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS).toBe(true);
    let err: unknown;
    try {
      assertSupplierOrderWriteAllowed(ctx, { status: pending.status, supplierStatus }, flags, "accept");
    } catch (e) {
      err = e;
    }
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).details?.reason).toBe("supplier_suspended");
    expect(supplierOrderWriteAllowed(ctx, { status: "processing", supplierStatus }, flags)).toBe(true);
    // B-25 (limited access): writes only from Accepted onward.
    expect(supplierOrderWriteAllowed(ctx, { status: "pending_supplier_acceptance", supplierStatus }, flags, "write")).toBe(false);
    expect(supplierOrderWriteAllowed(ctx, { status: "shipped", supplierStatus }, flags)).toBe(true);

    // Off branch (production keeps both flags off): approved rules only, every write continues, accept included.
    await withFlag("FF_SUSPENDED_SUPPLIER_ORDERS", false, async () => {
      await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS", false, async () => {
        const off = await getFlags();
        expect(off.FF_SUSPENDED_SUPPLIER_ORDERS).toBe(false);
        expect(off.FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS).toBe(false);
        expect(supplierOrderWriteAllowed(ctx, { status: pending.status, supplierStatus }, off, "accept")).toBe(true);
        expect(supplierOrderWriteAllowed(ctx, { status: "pending_supplier_acceptance", supplierStatus }, off, "write")).toBe(true);
        expect(() => assertSupplierOrderWriteAllowed(ctx, { status: "processing", supplierStatus }, off)).not.toThrow();
      });
    });
  });
});

// ---- UPL-05: the five order purposes ----------------------------------------------------------------------------------
describe("UPL-05 order purposes (ADR-010 item 9 binding; ADR-009 item 3 view keys)", () => {
  it("order_document: uploader, supplier teammates (company), buyer (entity), staff 302; buyer B and supplier S2 404", async () => {
    const o = await order();
    const { f } = await documentWithFile({ type: "order", id: o.id }, s.sales, { kind: "supplier", id: S.id });
    await expect302(s.sales, f.id, "owner", "uploader");
    for (const role of ["owner", "manager", "logistics", "finance", "viewer"] as const) await expect302(s[role], f.id, "company", `supplier ${role}`);
    for (const role of BUYER_ROLES) await expect302(a[role], f.id, "entity", `buyer ${role}`);
    for (const role of STAFF) await expect302(staff[role], f.id, "staff", `staff ${role}`);
    await expect404(bOwner, f.id, "buyer B");
    await expect404(s2Owner, f.id, "supplier S2");
  });

  it("order_document on a buyer's cart Draft: the supplier 404; after Convert-to-order semantics (inquiry set) the supplier reads", async () => {
    const SC = await supplierCo();
    const scOwner = await supplierMember(SC.id, "owner");
    const cart = await order({ supplierId: SC.id, status: "draft" });
    const { f } = await documentWithFile({ type: "order", id: cart.id }, a.owner, { kind: "buyer", id: buyerA.id });
    await expect302(a.viewer, f.id, "company", "buyer teammate");
    await expect404(scOwner, f.id, "supplier on a cart Draft");
    const inq = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: buyerA.id, supplierId: SC.id, createdById: a.owner.id, quantity: 1, unit: "pcs", status: "replied" },
    });
    await db.order.update({ where: { id: cart.id }, data: { inquiryId: inq.id } });
    await expect302(scOwner, f.id, "entity", "supplier on a Convert-to-order Draft");
  });

  it("shipment_document: supplier teammates (supplier.shipments.view), the buyer through the shipment's order, staff 302; other companies 404", async () => {
    const o = await order({ status: "shipped" });
    const sh = await shipment(o.id);
    const { f } = await documentWithFile({ type: "shipment", id: sh.id }, s.logistics, { kind: "supplier", id: S.id });
    await expect302(s.logistics, f.id, "owner", "uploader");
    await expect302(s.sales, f.id, "company", "supplier sales");
    await expect302(a.viewer, f.id, "entity", "buyer viewer");
    await expect302(staff.moderator, f.id, "staff", "moderator (admin.orders.view)");
    await expect404(bOwner, f.id, "buyer B");
    await expect404(s2Owner, f.id, "supplier S2");
  });

  it("delivery_photo: buyer teammates (company), the supplier (entity), staff 302; other companies 404", async () => {
    const { f } = await photoOrder();
    await expect302(a.owner, f.id, "owner", "uploader");
    await expect302(a.viewer, f.id, "company", "buyer viewer");
    await expect302(s.logistics, f.id, "entity", "supplier logistics");
    await expect302(staff.finance, f.id, "staff", "staff finance");
    await expect404(bOwner, f.id, "buyer B");
    await expect404(s2Owner, f.id, "supplier S2");
  });

  it("order_message_attachment: both parties and staff 302; other companies 404; an internal-flagged row is the other party's 404", async () => {
    const o = await order();
    const { f } = await messageWithFile(o.id, a.owner, { kind: "buyer", id: buyerA.id });
    await expect302(a.viewer, f.id, "company", "buyer viewer");
    await expect302(s.logistics, f.id, "entity", "supplier logistics");
    await expect302(staff.support, f.id, "staff", "support");
    await expect404(bOwner, f.id, "buyer B");
    await expect404(s2Owner, f.id, "supplier S2");
    const internal = await messageWithFile(o.id, s.sales, { kind: "supplier", id: S.id }, { internal: true });
    await expect404(a.viewer, internal.f.id, "buyer on an internal-flagged order message");
    await expect404(staff.support, internal.f.id, "staff on an internal-flagged order message");
  });

  it("delivery_evidence is staff-only: the uploader and staff with admin.shipments.view 302; verification, moderator, buyer and supplier members 404", async () => {
    const { f } = await evidenceShipment();
    await expect302(staff.operations, f.id, "owner", "uploader");
    for (const role of ["super_admin", "finance", "disputes", "support"] as const) await expect302(staff[role], f.id, "staff", `staff ${role}`);
    for (const role of ["verification", "moderator"] as const) await expect404(staff[role], f.id, `staff ${role}`);
    for (const role of BUYER_ROLES) await expect404(a[role], f.id, `buyer ${role}`);
    for (const role of SUPPLIER_ROLES) await expect404(s[role], f.id, `supplier ${role}`);
  });

  it("ASHP-06 incident evidence (FF_SHIPMENT_INCIDENTS) is staff-readable like delivery evidence; parties 404; not listed on an incident of that shipment 404", async () => {
    const o = await order({ status: "in_transit" });
    const sh = await shipment(o.id);
    const f = await file("delivery_evidence", staff.operations.id, null);
    await db.shipmentException.create({ data: { shipmentId: sh.id, type: "damaged", description: "Crushed cartons (fictional)", evidenceFileIds: [f.id], openedById: staff.operations.id } });
    await attach(f.id, "Shipment", sh.id);
    await expect302(staff.operations, f.id, "owner", "uploader");
    for (const role of ["super_admin", "finance", "disputes", "support"] as const) await expect302(staff[role], f.id, "staff", `staff ${role}`);
    for (const role of ["verification", "moderator"] as const) await expect404(staff[role], f.id, `staff ${role}`);
    for (const role of BUYER_ROLES) await expect404(a[role], f.id, `buyer ${role}`);
    for (const role of SUPPLIER_ROLES) await expect404(s[role], f.id, `supplier ${role}`);
    // Listed on an incident of ANOTHER shipment: not bound to the shipment it is attached to.
    const other = await shipment((await order({ status: "in_transit" })).id);
    const stray = await file("delivery_evidence", staff.operations.id, null);
    await db.shipmentException.create({ data: { shipmentId: other.id, type: "lost", description: "Missing pallet (fictional)", evidenceFileIds: [stray.id], openedById: staff.operations.id } });
    await attach(stray.id, "Shipment", sh.id);
    await expect404(staff.super_admin, stray.id, "incident evidence of another shipment");
  });

  it("binding: purpose ↔ type, file listed on the entity, deleted rows — anything else 404", async () => {
    const o = await order({ status: "shipped" });
    const sh = await shipment(o.id);
    // An order_document attached to a shipment-owned Document.
    const wrongOwner = await documentWithFile({ type: "shipment", id: sh.id }, s.sales, { kind: "supplier", id: S.id }, "order_document");
    await expect404(a.viewer, wrongOwner.f.id, "order_document on a shipment document");
    // A deleted document.
    const deleted = await documentWithFile({ type: "order", id: o.id }, s.sales, { kind: "supplier", id: S.id });
    await db.document.update({ where: { id: deleted.d.id }, data: { deletedAt: new Date() } });
    await expect404(a.viewer, deleted.f.id, "deleted document");
    // A delivery photo attached to the order but not its delivery_photo_file_id.
    const { o: po } = await photoOrder();
    const stray = await file("delivery_photo", s2Owner.id, null);
    await attach(stray.id, "Order", po.id);
    await expect404(s.sales, stray.id, "delivery_photo not on the order");
    // An order message file not listed on the message; an inquiry_attachment on an order message; an order file on an
    // inquiry message.
    const { m } = await messageWithFile(o.id, a.owner, { kind: "buyer", id: buyerA.id });
    const unlisted = await file("order_message_attachment", s2Owner.id, null);
    await attach(unlisted.id, "Message", m.id);
    await expect404(s.sales, unlisted.id, "unlisted order message file");
    const wrongPurpose = await file("inquiry_attachment", s2Owner.id, null);
    await db.message.update({ where: { id: m.id }, data: { attachmentFileIds: { push: wrongPurpose.id } } });
    await attach(wrongPurpose.id, "Message", m.id);
    await expect404(s.sales, wrongPurpose.id, "inquiry_attachment on an order message");
    const inq = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: buyerA.id, supplierId: S.id, createdById: a.owner.id, quantity: 1, unit: "pcs", status: "replied" },
    });
    const onInquiry = await messageWithFile(inq.id, a.owner, null, { threadType: "inquiry" });
    await expect404(s.sales, onInquiry.f.id, "order_message_attachment on an inquiry message");
    // Delivery evidence attached to a shipment that does not list it; evidence attached as a Document.
    const ev = await file("delivery_evidence", s2Owner.id, null);
    await attach(ev.id, "Shipment", sh.id);
    await expect404(staff.support, ev.id, "evidence not listed");
    const evDoc = await documentWithFile({ type: "shipment", id: sh.id }, s2Owner, null, "delivery_evidence");
    await expect404(staff.support, evDoc.f.id, "evidence as a Document");
  });

  it("\"view as\" a buyer viewer: reads the buyer's order files, never another buyer's nor delivery evidence; the audit row names the staff member", async () => {
    const admin = await staffWith2fa(["super_admin"], `oa-imp2-${token().slice(0, 5)}`);
    const { f: photo } = await photoOrder();
    const { f: evidence } = await evidenceShipment();
    const other = await db.order.create({
      data: { id: randomUUID(), buyerCompanyId: buyerB.id, supplierId: S.id, createdById: bOwner.id, status: "processing", subtotalMinor: 10n, totalMinor: 10n },
    });
    const { f: foreign } = await documentWithFile({ type: "order", id: other.id }, s.sales, { kind: "supplier", id: S.id });
    const started = await call(startImp, "/api/v1/admin/impersonation", { jar: admin.jar, body: { targetUserId: a.viewer.id, reason: `Fictional case ${RUN}` } });
    expect(started.status).toBe(201);
    const row = await expect302(admin, photo.id, "company", "own delivery photo");
    expect(row.actorId).toBe(admin.id);
    expect(row.metadata).toMatchObject({ impersonationId: expect.any(String), viewingAsUserId: a.viewer.id });
    await expect404(admin, foreign.id, "buyer B's order document");
    await expect404(admin, evidence.id, "delivery evidence (no staff key during view-as)");
  });
});
