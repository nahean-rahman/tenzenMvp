// T4-19 SINQ-08 Convert to order (D7) and T4-F3 SINQ-13 assignees, through the real route handlers and database.
// SINQ-08: happy path (Draft prefilled lines / currency / incoterm / payment terms, quotation linkage, inquiry
// Converted to Order through the state service, one audit row each, buyer notice BR-NOT-06, first order message,
// placed_by_user_id null), Draft visible to both companies (D7) and not a cart, second conversion 409, idempotency
// (required key, replay), roles (logistics / finance / viewer 403), other company 404, suspended 403, 422 lines.
// SINQ-13: active same-company members only, id + name + isCaller, sorted, Finance 403, buyers 403, no-store.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  inquiryConvertToOrderResultSchema,
  supplierInquiryAssigneeListSchema,
  supplierOrderSchema,
  type MembershipRole,
} from "@tenzen/shared";
import { POST as convertRoute } from "../../apps/web/src/app/api/v1/supplier/inquiries/[inquiryId]/convert-to-order/route";
import { GET as assigneesRoute } from "../../apps/web/src/app/api/v1/supplier/inquiries/assignees/route";
import { GET as orderDetail } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/route";
import { DELETE as deleteDraftRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { POST as cancelRoute } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/cancel/route";
import { resolveSession } from "../../apps/web/src/server/session";
import { buyerCanReadOrder, orderAccessSelect } from "../../apps/web/src/server/services/order-access";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { makeCategory } from "./_supplier";
import { withFlag } from "./_products";

afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");
type Member = { id: string; email: string; jar: Jar; name: string };

async function supplierCo(tag: string, status: "active" | "suspended" = "active") {
  return db.supplierCompany.create({
    data: { id: randomUUID(), legalName: `Convert ${tag} Ltd (fictional)`, brandName: `Convert ${tag}`, slug: `conv-${tag}-${token()}`, companyType: "manufacturer", status, verificationLevel: "verified" },
  });
}
async function member(companyId: string, role: MembershipRole, name: string): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`conv-${role}`), name });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, email: user.email, jar, name };
}

const tag = token();
let S: Awaited<ReturnType<typeof supplierCo>>;
let S2: Awaited<ReturnType<typeof supplierCo>>;
const s = {} as Record<"owner" | "manager" | "sales" | "logistics" | "finance" | "viewer", Member>;
let s2Owner: Member;
let buyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
let bOwner: Member;
let bViewer: Member;
let product: { id: string; publicId: string };
let archived: { id: string; publicId: string };

beforeAll(async () => {
  S = await supplierCo(tag);
  S2 = await supplierCo(`${tag}b`);
  s.owner = await member(S.id, "owner", `Zed Owner ${tag}`);
  s.manager = await member(S.id, "manager", `Amy Manager ${tag}`);
  s.sales = await member(S.id, "sales", `Mia Sales ${tag}`);
  s.logistics = await member(S.id, "logistics", `Lee Logistics ${tag}`);
  s.finance = await member(S.id, "finance", `Fay Finance ${tag}`);
  s.viewer = await member(S.id, "viewer", `Val Viewer ${tag}`);
  s2Owner = await member(S2.id, "owner", `Other Owner ${tag}`);
  buyer = await makeBuyerCompany(tag);
  bOwner = { ...(await buyerMemberOf(buyer.id, "owner", `conv-bo-${tag}`)), name: "" };
  bViewer = { ...(await buyerMemberOf(buyer.id, "viewer", `conv-bv-${tag}`)), name: "" };
  const category = await makeCategory();
  product = await db.product.create({
    data: { id: randomUUID(), supplierId: S.id, name: `Seagrass baskets ${tag} (fictional)`, slug: `seagrass-${tag}`, categoryId: category.id, unit: "pcs", status: "approved", moq: 100 },
    select: { id: true, publicId: true },
  });
  archived = await db.product.create({
    data: { id: randomUUID(), supplierId: S.id, name: `Old baskets ${tag} (fictional)`, slug: `old-${tag}`, categoryId: category.id, unit: "pcs", status: "archived", archivedAt: new Date() },
    select: { id: true, publicId: true },
  });
});

async function inquiry(over: { status?: string; supplierId?: string } = {}) {
  return db.inquiry.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.id,
      supplierId: over.supplierId ?? S.id,
      createdById: bOwner.id,
      productId: product.id,
      quantity: 500,
      unit: "pcs",
      status: (over.status ?? "quoted") as never,
    },
  });
}

const body = (over: Record<string, unknown> = {}) => ({
  currency: "USD",
  incoterm: "FOB",
  paymentTerms: "tt_30_70",
  lines: [
    { productId: product.publicId, name: `Seagrass baskets ${tag} (fictional)`, specs: "Natural, 30 cm", quantity: 500, unit: "pcs", unitPrice: { amountMinor: 450, currency: "USD" } },
    { productId: null, name: "Custom hang tags", quantity: 500, unit: "pcs", unitPrice: { amountMinor: 12, currency: "USD" } },
  ],
  message: "Draft ready for your review.",
  ...over,
});
const convert = (jar: Jar, id: string, b: unknown = body(), key: string | null = randomUUID()) =>
  call(convertRoute, `/api/v1/supplier/inquiries/${id}/convert-to-order`, {
    method: "POST",
    jar,
    params: { inquiryId: id },
    body: b,
    headers: key ? { "idempotency-key": key } : {},
  });
const auditActions = async (entityId: string) => (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);

describe("SINQ-08 Convert to order (D7)", () => {
  it("sales converts: Draft with the supplier's lines and terms, quotation linked, inquiry Converted to Order, audit, buyer notice, first message", async () => {
    const inq = await inquiry();
    const q = await db.quotation.create({
      data: { id: randomUUID(), supplierId: S.id, buyerCompanyId: buyer.id, inquiryId: inq.id, quantity: 500, unit: "pcs", unitPriceMinor: 450n, totalMinor: 225_000n, currency: "USD", validUntil: new Date("2099-12-31"), status: "submitted", submittedAt: new Date() },
    });
    const res = await convert(s.sales.jar, inq.publicId);
    expect(res.status).toBe(201);
    const out = inquiryConvertToOrderResultSchema.parse(await json(res));
    expect(out.inquiry).toEqual({ id: inq.publicId, status: "converted_order" });
    expect(out.order).toMatchObject({
      status: "draft",
      source: { kind: "inquiry", inquiryId: inq.publicId, quotationId: q.publicId },
      currency: "USD",
      incoterm: "FOB",
      paymentTermsCode: "tt_30_70",
      subtotal: { amountMinor: 500 * 450 + 500 * 12, currency: "USD" },
      shippingCost: { amountMinor: 0, currency: "USD" },
      fxRateToUsd: null,
      acceptanceDeadline: null,
      buyer: { company: { id: buyer.publicId }, contact: null },
    });
    expect(out.order.lines.map((l) => [l.product?.id ?? null, l.name, l.quantity, l.unitPrice.amountMinor, l.specs])).toEqual([
      [product.publicId, `Seagrass baskets ${tag} (fictional)`, 500, 450, { description: "Natural, 30 cm" }],
      [null, "Custom hang tags", 500, 12, null],
    ]);
    const order = await db.order.findUniqueOrThrow({ where: { publicId: out.order.id } });
    expect(order).toMatchObject({ inquiryId: inq.id, quotationId: q.id, createdById: s.sales.id, placedByUserId: null, supplierId: S.id, buyerCompanyId: buyer.id });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
    expect(await auditActions(order.id)).toEqual(["order.created"]);
    expect(await auditActions(inq.id)).toEqual(["inquiry.converted_to_order"]);
    const notices = await db.notification.findMany({ where: { type: "order.draft_created_buyer", data: { path: ["orderId"], equals: order.publicId } } });
    expect(notices.map((n) => n.userId).sort()).toEqual([bOwner.id, bViewer.id].sort());
    expect(notices[0]!.link).toBe(`/buyer/orders/${order.publicId}`);
    const msgs = await db.message.findMany({ where: { threadType: "order", threadId: order.id } });
    expect(msgs.map((m) => [m.body, m.senderId])).toEqual([["Draft ready for your review.", s.sales.id]]);

    // D7: visible to both companies; not the buyer's cart Draft.
    const buyerCtx = (await resolveSession(new Headers({ cookie: bOwner.jar.header() }))).ctx!;
    expect(buyerCanReadOrder(buyerCtx, await db.order.findUniqueOrThrow({ where: { id: order.id }, select: orderAccessSelect }))).toBe(true);
    const viewerRes = await call(orderDetail, `/api/v1/supplier/orders/${order.publicId}`, { jar: s.viewer.jar, params: { orderId: order.publicId } });
    expect(viewerRes.status).toBe(200);
    expect(supplierOrderSchema.parse(await json(viewerRes)).id).toBe(order.publicId);
  });

  it("a second conversion is 409 invalid_state_transition; the same key replays; a missing key is 422", async () => {
    const inq = await inquiry({ status: "replied" });
    expect((await convert(s.owner.jar, inq.publicId, body(), null)).status).toBe(422);
    const key = randomUUID();
    const first = await convert(s.owner.jar, inq.publicId, body(), key);
    expect(first.status).toBe(201);
    const replay = await convert(s.owner.jar, inq.publicId, body(), key);
    expect(replay.status).toBe(201);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    const second = await convert(s.manager.jar, inq.publicId);
    expect(second.status).toBe(409);
    expect((await json(second)).error.details).toMatchObject({ reason: "invalid_state_transition", entity: "inquiry", attemptedAction: "convert_to_order" });
    expect(await db.order.count({ where: { inquiryId: inq.id } })).toBe(1);
    expect(await auditActions(inq.id)).toEqual(["inquiry.converted_to_order"]);
    const closed = await inquiry({ status: "closed" });
    expect((await convert(s.owner.jar, closed.publicId)).status).toBe(409);
  });

  it("roles: logistics, finance and viewer 403; another company's inquiry 404; a buyer 403; nothing written", async () => {
    const inq = await inquiry();
    for (const m of [s.logistics, s.finance, s.viewer]) expect((await convert(m.jar, inq.publicId)).status).toBe(403);
    expect((await convert(s2Owner.jar, inq.publicId)).status).toBe(404);
    expect((await convert(bOwner.jar, inq.publicId)).status).toBe(403);
    expect((await convert(s.owner.jar, "INQ-99999999")).status).toBe(404);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("quoted");
    expect(await db.order.count({ where: { inquiryId: inq.id } })).toBe(0);
  });

  it("422: archived or other company's product, currency mismatch, empty lines; a suspended supplier is 403 supplier_suspended", async () => {
    const inq = await inquiry();
    const otherProduct = await db.product.create({
      data: { id: randomUUID(), supplierId: S2.id, categoryId: (await makeCategory()).id, unit: "pcs", moq: 10, name: `Other ${tag} (fictional)`, slug: `other-${tag}`, status: "approved" },
      select: { publicId: true },
    });
    const line = (over: Record<string, unknown>) => ({ productId: null, name: "Item", quantity: 1, unit: "pcs", unitPrice: { amountMinor: 100, currency: "USD" }, ...over });
    for (const [b, path] of [
      [body({ lines: [line({ productId: archived.publicId })] }), "lines.0.productId"],
      [body({ lines: [line({ productId: otherProduct.publicId })] }), "lines.0.productId"],
      [body({ lines: [line({ unitPrice: { amountMinor: 100, currency: "BDT" } })] }), "lines.0.unitPrice.currency"],
      [body({ lines: [line({ unitPrice: { amountMinor: 0, currency: "USD" } })] }), "lines.0.unitPrice.amountMinor"],
      // Security M4 L-5: unit prices stop at MONEY_MINOR_MAX (the quotation bound; the schema's safe-integer rule) and
      // a line total past it is 422 too_big, never a 500 from the int64 columns.
      [body({ lines: [line({ unitPrice: { amountMinor: 9_007_199_254_740_992, currency: "USD" } })] }), "lines.0.unitPrice.amountMinor"],
      [body({ lines: [line({ quantity: 2, unitPrice: { amountMinor: 9_007_199_254_740_991, currency: "USD" } })] }), "lines.0"],
      [body({ lines: [line({ quantity: 1, unitPrice: { amountMinor: 5_000_000_000_000_000, currency: "USD" } }), line({ quantity: 1, unitPrice: { amountMinor: 5_000_000_000_000_000, currency: "USD" } })] }), "lines"],
      [body({ lines: [] }), "lines"],
    ] as const) {
      const res = await convert(s.owner.jar, inq.publicId, b);
      expect(res.status, path).toBe(422);
      expect((await json(res)).error.details.issues.map((i: { path: string }) => i.path)).toContain(path);
    }
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("quoted");

    const SS = await supplierCo(`${tag}s`, "suspended");
    const so = await member(SS.id, "owner", `Suspended ${tag}`);
    const sInq = await inquiry({ supplierId: SS.id });
    const res = await convert(so.jar, sInq.publicId);
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("supplier_suspended");
  });
});

// ---- B-94 / BR-INQ-18 (proposed, FF_INQUIRY_REOPEN_ON_DRAFT_END; T4-43, review M4 R-2) ------------------------------
describe("a converted Draft that is deleted or cancelled (B-94)", () => {
  const del = (id: string) => call(deleteDraftRoute, `/api/v1/buyer/orders/${id}`, { method: "DELETE", jar: bOwner.jar, params: { orderId: id } });
  const cancel = (id: string) =>
    call(cancelRoute, `/api/v1/buyer/orders/${id}/cancel`, { method: "POST", jar: bOwner.jar, params: { orderId: id }, body: { reason: "Not needed any more (fictional)" } });
  const statusOf = async (id: string) => (await db.inquiry.findUniqueOrThrow({ where: { id } })).status;
  const reopenNotices = (orderId: string) =>
    db.notification.findMany({ where: { type: "order.draft_ended_supplier", data: { path: ["orderId"], equals: orderId } }, select: { userId: true, link: true } });

  it("flag off (production; B-94 is approved outside production only): the inquiry stays converted_order and nobody is told", async () => {
    // Off branch kept on purpose: production keeps FF_INQUIRY_REOPEN_ON_DRAFT_END off (D-31).
    await withFlag("FF_INQUIRY_REOPEN_ON_DRAFT_END", false, async () => {
      const inq = await inquiry({ status: "replied" });
      const r = inquiryConvertToOrderResultSchema.parse(await json(await convert(s.sales.jar, inq.publicId)));
      expect((await del(r.order.id)).status).toBe(204);
      expect(await statusOf(inq.id)).toBe("converted_order");
      expect(await auditActions(inq.id)).toEqual(["inquiry.converted_to_order"]);
      expect(await reopenNotices(r.order.id)).toEqual([]);
    });
  });

  it("flag on: delete (ORD-04) and cancel (ORD-07) return the inquiry to its status before the conversion, tell the supplier, and allow a new conversion", async () => {
    await withFlag("FF_INQUIRY_REOPEN_ON_DRAFT_END", true, async () => {
      const inq = await inquiry({ status: "replied" });
      const first = inquiryConvertToOrderResultSchema.parse(await json(await convert(s.sales.jar, inq.publicId)));
      expect(await statusOf(inq.id)).toBe("converted_order");
      expect((await del(first.order.id)).status).toBe(204);
      expect(await statusOf(inq.id)).toBe("replied");
      const reopened = await db.auditLog.findFirstOrThrow({ where: { entityId: inq.id, action: "inquiry.reopened" } });
      expect(reopened).toMatchObject({ actorRole: "system", before: { status: "converted_order" }, after: { status: "replied" } });
      expect(reopened.metadata).toMatchObject({ orderId: first.order.id, ended: "deleted", triggeredBy: bOwner.id });
      const told = await reopenNotices(first.order.id);
      // Supplier members holding supplier.inquiries.view (owner, manager, sales, logistics, viewer; not finance).
      expect(told.map((n) => n.userId).sort()).toEqual([s.owner.id, s.manager.id, s.sales.id, s.logistics.id, s.viewer.id].sort());
      expect(new Set(told.map((n) => n.link))).toEqual(new Set([`/supplier/inquiries/${inq.publicId}`]));

      // Converted again, then the buyer cancels the Draft: back to `replied` once more.
      const second = await convert(s.sales.jar, inq.publicId);
      expect(second.status).toBe(201);
      const orderId = inquiryConvertToOrderResultSchema.parse(await json(second)).order.id;
      expect((await cancel(orderId)).status).toBe(200);
      expect(await statusOf(inq.id)).toBe("replied");
      expect((await db.auditLog.findFirstOrThrow({ where: { entityId: inq.id, action: "inquiry.reopened", metadata: { path: ["ended"], equals: "cancelled" } } })).metadata).toMatchObject({ orderId });
      expect(await reopenNotices(orderId)).toHaveLength(5);
      expect((await convert(s.sales.jar, inq.publicId)).status).toBe(201);
    });
  });

  it("flag on: a quoted inquiry returns to quoted; a submitted (non-Draft) cancel leaves the inquiry converted", async () => {
    await withFlag("FF_INQUIRY_REOPEN_ON_DRAFT_END", true, async () => {
      const inq = await inquiry({ status: "quoted" });
      const r = inquiryConvertToOrderResultSchema.parse(await json(await convert(s.sales.jar, inq.publicId)));
      expect((await del(r.order.id)).status).toBe(204);
      expect(await statusOf(inq.id)).toBe("quoted");

      const inq2 = await inquiry({ status: "replied" });
      const r2 = inquiryConvertToOrderResultSchema.parse(await json(await convert(s.sales.jar, inq2.publicId)));
      await db.order.updateMany({ where: { publicId: r2.order.id }, data: { status: "pending_supplier_acceptance", submittedAt: new Date(), acceptanceDeadline: new Date(Date.now() + 5 * 86_400_000) } });
      expect((await cancel(r2.order.id)).status).toBe(200);
      expect(await statusOf(inq2.id)).toBe("converted_order");
    });
  });
});

describe("SINQ-08 self-orders (BR-ORD-38 proposed, B-95; FF_BLOCK_SELF_ORDERS; T4-43)", () => {
  it("a supplier member who also belongs to the inquiry's buyer company converts with the flag off; on → 403 self_order", async () => {
    // Its own supplier company, so the SINQ-13 member list of S is unchanged.
    const SB = await supplierCo(`${tag}self`);
    const both = await member(SB.id, "sales", `Both ${tag}`);
    const sbOwner = await member(SB.id, "owner", `Self Owner ${tag}`);
    await db.membership.create({ data: { id: randomUUID(), userId: both.id, companyKind: "buyer", buyerCompanyId: buyer.id, role: "manager" } });
    const custom = body({ lines: [{ productId: null, name: "Custom tote", quantity: 100, unit: "pcs", unitPrice: { amountMinor: 300, currency: "USD" } }] });
    const inq = await inquiry({ status: "replied", supplierId: SB.id });
    await withFlag("FF_BLOCK_SELF_ORDERS", true, async () => {
      const r = await convert(both.jar, inq.publicId, custom);
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("self_order");
      expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("replied");
      // A member of the supplier only is not refused.
      expect((await convert(sbOwner.jar, (await inquiry({ status: "replied", supplierId: SB.id })).publicId, custom)).status).toBe(201);
    });
    // Off branch kept on purpose: production keeps FF_BLOCK_SELF_ORDERS off (B-95 approved outside production only).
    await withFlag("FF_BLOCK_SELF_ORDERS", false, async () => {
      expect((await convert(both.jar, inq.publicId, custom)).status).toBe(201);
    });
  });
});

describe("SINQ-13 assignees (T4-F3)", () => {
  it("active members of the caller's company only, id + name + isCaller, sorted by name; private no-store", async () => {
    const gone = await member(S.id, "sales", `Bob Suspended ${tag}`);
    await db.user.update({ where: { id: gone.id }, data: { status: "suspended" } });
    const res = await call(assigneesRoute, "/api/v1/supplier/inquiries/assignees", { jar: s.sales.jar });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const { items } = supplierInquiryAssigneeListSchema.parse(await json(res));
    expect(items.map((i) => i.name)).toEqual([s.manager, s.finance, s.logistics, s.sales, s.viewer, s.owner].map((m) => m.name));
    expect(items.filter((i) => i.isCaller).map((i) => i.id)).toEqual([s.sales.id]);
    expect(items.map((i) => i.id)).not.toContain(gone.id);
    expect(items.map((i) => i.id)).not.toContain(s2Owner.id);
    expect(Object.keys(items[0]!).sort()).toEqual(["id", "isCaller", "name"]);
  });

  it("every inquiry-viewing role reads it; Finance (no supplier.inquiries.view) and buyers are 403; signed out 401", async () => {
    for (const m of [s.owner, s.manager, s.logistics, s.viewer]) {
      expect((await call(assigneesRoute, "/api/v1/supplier/inquiries/assignees", { jar: m.jar })).status).toBe(200);
    }
    expect((await call(assigneesRoute, "/api/v1/supplier/inquiries/assignees", { jar: s.finance.jar })).status).toBe(403);
    expect((await call(assigneesRoute, "/api/v1/supplier/inquiries/assignees", { jar: bOwner.jar })).status).toBe(403);
    expect((await call(assigneesRoute, "/api/v1/supplier/inquiries/assignees")).status).toBe(401);
    const other = supplierInquiryAssigneeListSchema.parse(await json(await call(assigneesRoute, "/api/v1/supplier/inquiries/assignees", { jar: s2Owner.jar })));
    expect(other.items.map((i) => i.id)).toEqual([s2Owner.id]);
  });
});
