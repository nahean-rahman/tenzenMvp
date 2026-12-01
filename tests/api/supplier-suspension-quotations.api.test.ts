// T3-18 / carry-over C7, BR-SUP-03 (approved) on ASUP-03: suspending a supplier withdraws its open RFQ quotations
// (`submitted`, `revision_requested`, `revised`; head rows with `rfq_id`) in the suspension transaction through the
// trade-state module: reason "Supplier suspended", one system audit row per quotation, the buyer notice only with
// FF_NOTIFY_TRADE_EVENTS on (BR-NOT-20). Drafts, decided quotations, inquiry quotations, snapshots and quotations past
// validity are untouched. A failed suspension (409) withdraws nothing. Fixtures are unique per run (16-letter tokens),
// so the file is order- and shuffle-safe.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as suspend } from "../../apps/web/src/app/api/v1/admin/suppliers/[supplierId]/suspend/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, createUser, db, json, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { memberOf } from "./_supplier";
import { staff, withFlag } from "./_verification";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const RUN = token();
const DAY = 86_400_000;
let ver: Awaited<ReturnType<typeof staff>>;
let buyer: Awaited<ReturnType<typeof makeBuyerCompany>>;
let buyerViewer: Awaited<ReturnType<typeof buyerMemberOf>>;
let buyerUserId: string;

beforeAll(async () => {
  ver = await staff("verification", `Vera ${RUN}`);
  buyer = await makeBuyerCompany(RUN);
  buyerViewer = await buyerMemberOf(buyer.id, "viewer", `sus-${RUN.slice(0, 6)}`);
  buyerUserId = (await createUser({ email: uniqueEmail(`sus-rfq-${RUN.slice(0, 6)}`) })).id;
});

async function supplierCo() {
  const tag = token();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Suspend ${tag} Ltd (fictional)`,
      brandName: `Suspend ${tag}`,
      slug: `suspend-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
}

async function makeRfq(o: { heldAt?: Date } = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: buyer.id,
      createdById: buyerUserId,
      title: `Cotton tote bags ${token()} (fictional)`,
      description: "x",
      quantity: 500,
      unit: "pcs",
      deadline: new Date(Date.now() + 30 * DAY),
      status: "quotes_received",
      visibility: "all_verified",
      publishedAt: new Date(),
      heldAt: o.heldAt ?? null,
    },
  });
}

type QStatus = "draft" | "submitted" | "revision_requested" | "revised" | "accepted" | "rejected" | "withdrawn";
async function makeQuotation(
  supplierId: string,
  o: { rfqId?: string; inquiryId?: string; status: QStatus; validUntil?: Date; parent?: { id: string; publicId: string } },
) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId,
      buyerCompanyId: buyer.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      parentQuotationId: o.parent?.id ?? null,
      ...(o.parent ? { publicId: `${o.parent.publicId}-v1`, version: 1 } : {}),
      quantity: 500,
      unit: "pcs",
      unitPriceMinor: 120n,
      totalMinor: 60_000n,
      currency: "USD",
      validUntil: o.validUntil ?? new Date("2099-12-31"),
      status: o.status,
      submittedAt: o.status === "draft" ? null : new Date(),
      ...(o.status === "withdrawn" ? { withdrawReason: "Capacity", withdrawnAt: new Date() } : {}),
    },
  });
}

const doSuspend = (publicId: string) =>
  call(suspend, `/api/v1/admin/suppliers/${publicId}/suspend`, {
    method: "POST",
    jar: ver.jar,
    params: { supplierId: publicId },
    body: { reason: `Fake export certificates ${RUN}` },
  });
const auditRows = (entityId: string) => db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } });
const withdrawnNotices = (userId: string, quotationPublicId: string) =>
  db.notification.findMany({ where: { userId, type: "quotation.withdrawn", title: { contains: quotationPublicId } } });

describe("BR-SUP-03: ASUP-03 withdraws the supplier's open RFQ quotations", () => {
  it("submitted / revision_requested / revised RFQ quotations → withdrawn (system, reason, one audit row each); others untouched; no buyer notice with FF_NOTIFY_TRADE_EVENTS off", async () => {
    const sup = await supplierCo();
    await memberOf(sup.id, "owner", `sus-${RUN.slice(0, 6)}`);
    const other = await supplierCo();
    const rfq = await makeRfq();
    const open = await Promise.all(
      (["submitted", "revision_requested", "revised"] as const).map((status) => makeQuotation(sup.id, { rfqId: rfq.id, status })),
    );
    const draft = await makeQuotation(sup.id, { rfqId: rfq.id, status: "draft" });
    const rejected = await makeQuotation(sup.id, { rfqId: rfq.id, status: "rejected" });
    const overdue = await makeQuotation(sup.id, { rfqId: rfq.id, status: "submitted", validUntil: new Date(Date.now() - 3 * DAY) });
    const snapshot = await makeQuotation(sup.id, { rfqId: rfq.id, status: "revision_requested", parent: open[2]! });
    const inquiry = await db.inquiry.create({
      data: { id: randomUUID(), buyerCompanyId: buyer.id, supplierId: sup.id, createdById: buyerUserId, status: "quoted" },
    });
    const inquiryQuote = await makeQuotation(sup.id, { inquiryId: inquiry.id, status: "submitted" });
    const otherSupplierQuote = await makeQuotation(other.id, { rfqId: rfq.id, status: "submitted" });

    await withFlag("FF_NOTIFY_TRADE_EVENTS", false, async () => {
      const res = await doSuspend(sup.publicId);
      expect(res.status).toBe(200);
      expect((await json(res)).status).toBe("suspended");
    });

    for (const q of open) {
      const row = await db.quotation.findUniqueOrThrow({ where: { id: q.id } });
      expect(row).toMatchObject({ status: "withdrawn", withdrawReason: "Supplier suspended" });
      expect(row.withdrawnAt).not.toBeNull();
      const rows = await auditRows(q.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: "quotation.withdrawn", actorRole: "system", actorId: null });
      expect(rows[0]!.before).toMatchObject({ status: q.status });
      expect(rows[0]!.after).toMatchObject({ status: "withdrawn", withdrawReason: "Supplier suspended" });
      expect(rows[0]!.metadata).toMatchObject({ triggeredBy: ver.id, supplierId: sup.publicId });
      expect(await withdrawnNotices(buyerViewer.id, q.publicId)).toHaveLength(0);
    }
    for (const [q, status] of [
      [draft, "draft"],
      [rejected, "rejected"],
      [overdue, "submitted"],
      [snapshot, "revision_requested"],
      [inquiryQuote, "submitted"],
      [otherSupplierQuote, "submitted"],
    ] as const) {
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status, q.publicId).toBe(status);
      expect(await auditRows(q.id), q.publicId).toHaveLength(0);
    }
    // The RFQ itself does not change (ADR-008 item 3 row "Suspend supplier").
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfq.id } })).status).toBe("quotes_received");
  });

  it("FF_NOTIFY_TRADE_EVENTS on: the buyer's members holding buyer.quotations.view get `quotation.withdrawn` with the reason; a held RFQ is not notified", async () => {
    const sup = await supplierCo();
    const rfq = await makeRfq();
    const heldRfq = await makeRfq({ heldAt: new Date() });
    const q = await makeQuotation(sup.id, { rfqId: rfq.id, status: "submitted" });
    const heldQ = await makeQuotation(sup.id, { rfqId: heldRfq.id, status: "revised" });
    await withFlag("FF_NOTIFY_TRADE_EVENTS", true, async () => {
      expect((await doSuspend(sup.publicId)).status).toBe(200);
    });
    const notes = await withdrawnNotices(buyerViewer.id, q.publicId);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain("Supplier suspended");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: heldQ.id } })).status).toBe("withdrawn");
    expect(await withdrawnNotices(buyerViewer.id, heldQ.publicId)).toHaveLength(0);
  });

  it("an already suspended supplier is 409 and nothing is withdrawn", async () => {
    const sup = await supplierCo();
    await db.supplierCompany.update({ where: { id: sup.id }, data: { status: "suspended" } });
    const rfq = await makeRfq();
    const q = await makeQuotation(sup.id, { rfqId: rfq.id, status: "submitted" });
    expect((await doSuspend(sup.publicId)).status).toBe(409);
    expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
    expect(await auditRows(q.id)).toHaveLength(0);
  });
});
