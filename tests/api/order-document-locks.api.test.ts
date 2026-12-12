// T4-17 / D-31: the document locks of BR-ORD-34 (B-85 approved D-31, FF_ORDER_DOCUMENT_LOCKS): AORD-09 unlock,
// SORD-13 delete and SORD-14 replace. Off: nothing locks, a newer version is shown as current, AORD-09 / SORD-13 /
// SORD-14 answer 404. On: every upload locks; a newer version (SORD-08) is always allowed and the old one stays in
// history; a locked document can't be deleted or replaced (409 `document_locked`) until Operations unlock (audit
// `order.documents_unlocked`, staff-only timeline row), which allows one delete or replace; the remaining / new
// document is locked again. The buyer (ORD-11) sees every non-deleted document.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { adminOrderSchema, buyerOrderSchema, orderDocumentListSchema, type FlagKey } from "@tenzen/shared";
import { POST as addOrderDoc } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/documents/route";
import { DELETE as deleteDoc } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/documents/[documentId]/route";
import { POST as replaceDoc } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/documents/[documentId]/replace/route";
import { POST as addShipmentDoc } from "../../apps/web/src/app/api/v1/supplier/shipments/[shipmentId]/documents/route";
import { POST as unlock } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/unlock-documents/route";
import { GET as buyerOrder } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { GET as buyerDocs } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/documents/route";
import { GET as adminOrder } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, db, type Jar, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { memberOf } from "./_supplier";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

type Member = { id: string; jar: Jar };
let buyerId: string;
let buyerOwner: Member;
let supplierId: string;
let sOwner: Member;
let sLogistics: Member;
let otherOwner: Member;
let ops: Member;
let support: Member;

const LOCKS = "FF_ORDER_DOCUMENT_LOCKS" as FlagKey;

async function supplierCompany(tag: string) {
  return db.supplierCompany.create({
    data: { legalName: `ODL ${tag} Ltd (fictional)`, slug: `odl-${tag}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
  });
}

beforeAll(async () => {
  buyerId = (await makeBuyerCompany(randomUUID().slice(0, 8))).id;
  buyerOwner = await buyerMemberOf(buyerId, "owner", "odl-owner");
  supplierId = (await supplierCompany(randomUUID().slice(0, 8))).id;
  sOwner = await memberOf(supplierId, "owner", "odl-sown");
  sLogistics = await memberOf(supplierId, "logistics", "odl-slog");
  otherOwner = await memberOf((await supplierCompany(randomUUID().slice(0, 8))).id, "owner", "odl-other");
  ops = await staffWith2fa(["operations"], "odl-ops");
  support = await staffWith2fa(["support"], "odl-support");
});

const order = () =>
  db.order.create({
    data: {
      buyerCompanyId: buyerId,
      supplierId,
      createdById: buyerOwner.id,
      status: "processing",
      subtotalMinor: 1000n,
      totalMinor: 1000n,
      currency: "USD",
      submittedAt: new Date(),
      items: { create: [{ position: 0, name: "Jute bags (fictional)", quantity: 10, unit: "pieces", unitPriceMinor: 100n, lineTotalMinor: 1000n }] },
    },
  });
async function upload(owner: Member = sOwner, purpose: "order_document" | "shipment_document" = "order_document") {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: "pi.pdf",
      purpose,
      status: "ready",
      ownerId: owner.id,
      companyKind: "supplier",
      companyId: supplierId,
    },
  });
}
async function req(handler: Parameters<typeof call>[0], path: string, o: Parameters<typeof call>[2] = {}) {
  const res = await call(handler, path, o);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as Json };
}
const addDoc = (publicId: string, uploadId: string) =>
  req(addOrderDoc, `/api/v1/supplier/orders/${publicId}/documents`, { jar: sOwner.jar, params: { orderId: publicId }, body: { uploadId, kind: "pi" } });
const docPath = (publicId: string, documentId: string) => `/api/v1/supplier/orders/${publicId}/documents/${documentId}`;
const del = (publicId: string, documentId: string, m: Member = sOwner) =>
  req(deleteDoc, docPath(publicId, documentId), { method: "DELETE", jar: m.jar, params: { orderId: publicId, documentId } });
const replace = (publicId: string, documentId: string, uploadId: string, m: Member = sOwner) =>
  req(replaceDoc, `${docPath(publicId, documentId)}/replace`, { jar: m.jar, params: { orderId: publicId, documentId }, body: { uploadId } });
const unlockPath = (publicId: string) => `/api/v1/admin/orders/${publicId}/unlock-documents`;
/** AORD-09 unlocks ONE current locked document (B-85 approved D-31). */
const unlockOk = async (publicId: string, documentId: string) => {
  const r = await req(unlock, unlockPath(publicId), { jar: ops.jar, params: { orderId: publicId }, body: { documentId, reason: "Supplier uploaded the wrong PI" } });
  expect(r.status).toBe(200);
};
const unlockAction = async (m: Member, publicId: string) =>
  adminOrderSchema.parse((await req(adminOrder, `/api/v1/admin/orders/${publicId}`, { jar: m.jar, params: { orderId: publicId } })).body).actions.unlockDocuments;
const buyerList = async (publicId: string) =>
  orderDocumentListSchema.parse((await req(buyerDocs, `/api/v1/buyer/orders/${publicId}/documents`, { jar: buyerOwner.jar, params: { orderId: publicId } })).body);
const audits = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((x) => x.action);

describe("AORD-09 unlock documents and document locks (FF_ORDER_DOCUMENT_LOCKS, B-85 approved D-31)", () => {
  it("off branch (production keeps the flag off): 404, nothing locks, a newer version is current, SORD-13/14 404", async () => {
    const o = await order();
    await withFlag(LOCKS, false, async () => {
      const d1 = (await addDoc(o.publicId, (await upload()).id)).body;
      expect(d1.locked).toBeUndefined();
      const d2 = await addDoc(o.publicId, (await upload()).id);
      expect(d2.status).toBe(201);
      expect(d2.body).toMatchObject({ current: true });
      expect((await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { documentId: d2.body.id, reason: "Supplier uploaded the wrong PI" } })).status).toBe(404);
      // The endpoints do not exist while off, even for an unlocked document.
      expect((await del(o.publicId, d2.body.id)).status).toBe(404);
      expect((await replace(o.publicId, d2.body.id, (await upload()).id)).status).toBe(404);
      expect((await buyerList(o.publicId)).items.map((d) => [d.id, d.current])).toEqual([[d2.body.id, true], [d1.id, false]]);
    });
    expect(await db.document.count({ where: { ownerId: o.id, locked: true } })).toBe(0);
    expect(await db.document.count({ where: { ownerId: o.id, deletedAt: { not: null } } })).toBe(0);
    // A locked row (crafted) does not show the action while the flag is off.
    await db.document.updateMany({ where: { ownerId: o.id }, data: { locked: true } });
    await withFlag(LOCKS, false, async () => {
      expect(await unlockAction(ops, o.publicId)).toBe(false);
    });
  });

  it("flag on: uploads lock, a newer version needs no unlock, Ops unlock (audit + staff-only timeline) is Operations-only", async () => {
    const o = await order();
    await withFlag(LOCKS, true, async () => {
      // No such document on this order: 404 (B-85: Operations unlock one named document).
      const none = await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { documentId: "00000000-0000-7000-8000-000000000000", reason: "Nothing to unlock yet" } });
      expect(none.status).toBe(404);
      expect(await unlockAction(ops, o.publicId)).toBe(false);
      const d1 = (await addDoc(o.publicId, (await upload()).id)).body;
      expect(d1.locked).toBe(true);
      // actions.unlockDocuments: flag on, a locked document, and admin.orders.intervene (Operations yes, Support no).
      expect(await unlockAction(ops, o.publicId)).toBe(true);
      expect(await unlockAction(support, o.publicId)).toBe(false);
      // A newer version is always allowed; the old one stays in history (locked).
      const d2 = await addDoc(o.publicId, (await upload()).id);
      expect(d2.status).toBe(201);
      expect(d2.body).toMatchObject({ locked: true, current: true });
      expect(await db.document.findUniqueOrThrow({ where: { id: d2.body.id } })).toMatchObject({ version: 2, supersedesId: d1.id, locked: true });
      expect((await buyerList(o.publicId)).items.map((d) => [d.id, d.current, d.locked])).toEqual([[d2.body.id, true, true], [d1.id, false, true]]);
      expect((await req(unlock, unlockPath(o.publicId), { jar: support.jar, params: { orderId: o.publicId }, body: { documentId: d2.body.id, reason: "Wrong PI" } })).status).toBe(403);
      expect((await req(unlock, unlockPath(o.publicId), { jar: sOwner.jar, params: { orderId: o.publicId }, body: { documentId: d2.body.id, reason: "Wrong PI" } })).status).toBe(403);
      // Only the current version can be unlocked: the superseded d1 is 409 not_current.
      const old = await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { documentId: d1.id, reason: "Wrong PI" } });
      expect(old.status).toBe(409);
      expect(old.body.error.details.reason).toBe("not_current");
      const ok = await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { documentId: d2.body.id, reason: "Supplier uploaded the wrong PI" } });
      expect(ok.status).toBe(200);
      // Nothing current is locked any more, so the action is gone; d1 (history) stays locked.
      expect(adminOrderSchema.parse(ok.body)).toMatchObject({ id: o.publicId, actions: { unlockDocuments: false } });
      expect(await db.document.findUniqueOrThrow({ where: { id: d1.id } })).toMatchObject({ locked: true });
      // Unlocking it again is 409: it is no longer locked.
      const again = await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { documentId: d2.body.id, reason: "Again" } });
      expect(again.status).toBe(409);
      expect(again.body.error.details.attemptedAction).toBe("unlock_documents");
      expect(await audits(o.id)).toContain("order.documents_unlocked");
      expect(await db.document.findUniqueOrThrow({ where: { id: d2.body.id } })).toMatchObject({ locked: false, unlockReason: "Supplier uploaded the wrong PI", unlockedById: ops.id });
      expect(await db.orderEvent.findFirstOrThrow({ where: { orderId: o.id, kind: "documents_unlocked" } })).toMatchObject({ visibility: "staff" });
      const party = buyerOrderSchema.parse((await req(buyerOrder, `/api/v1/buyer/orders/${o.publicId}`, { jar: buyerOwner.jar, params: { orderId: o.publicId } })).body);
      expect(party.timeline.some((e) => e.kind === "documents_unlocked")).toBe(false);
      // The next upload locks an unlocked document it supersedes again.
      const d3 = (await addDoc(o.publicId, (await upload()).id)).body;
      expect(d3).toMatchObject({ locked: true, current: true });
      expect(await db.document.findUniqueOrThrow({ where: { id: d2.body.id } })).toMatchObject({ locked: true });
    });
  });
});

describe("SORD-13 delete / SORD-14 replace (BR-ORD-34, FF_ORDER_DOCUMENT_LOCKS)", () => {
  it("locked 409 document_locked; after an unlock one replace (not kept in history), relocked; then one delete (previous version current again)", async () => {
    const o = await order();
    await withFlag(LOCKS, true, async () => {
      const d1 = (await addDoc(o.publicId, (await upload()).id)).body;
      const d2 = (await addDoc(o.publicId, (await upload()).id)).body;
      for (const r of [await del(o.publicId, d2.id), await replace(o.publicId, d2.id, (await upload()).id)]) {
        expect(r.status).toBe(409);
        expect(r.body.error.details).toMatchObject({ reason: "document_locked", documentId: d2.id });
      }
      await unlockOk(o.publicId, d2.id);
      // Only the current version of a chain can be deleted or replaced: d1 is history and stays locked (the unlock
      // was for d2 only), so it is refused.
      const early = await del(o.publicId, d1.id);
      expect(early.status).toBe(409);
      expect(early.body.error.details.reason).toBe("document_locked");

      // Replace: the replaced row is soft-deleted and leaves the history; the new row takes its place, locked.
      const f3 = await upload();
      const r3 = await replace(o.publicId, d2.id, f3.id);
      expect(r3.status).toBe(201);
      expect(r3.body).toMatchObject({ kind: "pi", current: true, locked: true, contentUrl: `/api/v1/uploads/${f3.id}/content` });
      const d3 = r3.body;
      expect(await db.document.findUniqueOrThrow({ where: { id: d3.id } })).toMatchObject({ version: 2, supersedesId: d1.id, locked: true });
      expect(await db.document.findUniqueOrThrow({ where: { id: d2.id } })).toMatchObject({ supersedesId: null, deletedAt: expect.any(Date) });
      expect(await db.fileObject.findUniqueOrThrow({ where: { id: f3.id } })).toMatchObject({ status: "attached", attachedId: d3.id });
      expect((await buyerList(o.publicId)).items.map((d) => [d.id, d.current])).toEqual([[d3.id, true], [d1.id, false]]);
      expect(await db.orderEvent.count({ where: { orderId: o.id, kind: "document_uploaded" } })).toBe(3);
      // The unlock is used up.
      expect((await replace(o.publicId, d3.id, (await upload()).id)).status).toBe(409);
      expect((await del(o.publicId, d3.id)).body.error.details.reason).toBe("document_locked");

      // Delete: soft delete; the previous version is current again (and locked); a repeat is 404.
      await unlockOk(o.publicId, d3.id);
      expect((await del(o.publicId, d3.id)).status).toBe(204);
      expect(await db.document.findUniqueOrThrow({ where: { id: d3.id } })).toMatchObject({ supersedesId: null, deletedAt: expect.any(Date) });
      expect(await db.document.findUniqueOrThrow({ where: { id: d1.id } })).toMatchObject({ locked: true, deletedAt: null });
      expect((await buyerList(o.publicId)).items.map((d) => [d.id, d.current, d.locked])).toEqual([[d1.id, true, true]]);
      expect((await del(o.publicId, d3.id)).status).toBe(404);
      expect((await del(o.publicId, d1.id)).body.error.details.reason).toBe("document_locked");
      expect(await audits(o.id)).toEqual([
        "order.document_added",
        "order.document_added",
        "order.documents_unlocked",
        "order.document_replaced",
        "order.documents_unlocked",
        "order.document_deleted",
      ]);
      const replaced = await db.auditLog.findFirstOrThrow({ where: { entityId: o.id, action: "order.document_replaced" } });
      expect(replaced).toMatchObject({ before: { documentId: d2.id, locked: false }, after: { documentId: d3.id, locked: true } });
      // A newer upload after the delete continues the chain from the remaining version.
      const d4 = (await addDoc(o.publicId, (await upload()).id)).body;
      expect(await db.document.findUniqueOrThrow({ where: { id: d4.id } })).toMatchObject({ version: 2, supersedesId: d1.id, locked: true });
    });
  });

  it("shipment documents: logistics deletes an unlocked B/L (audit shipment.document_deleted); the key follows the owner and kind", async () => {
    const o = await order();
    const sh = await db.shipment.create({ data: { orderId: o.id, method: "air", status: "ready" } });
    await withFlag(LOCKS, true, async () => {
      const bl = await req(addShipmentDoc, `/api/v1/supplier/shipments/${sh.publicId}/documents`, {
        jar: sLogistics.jar,
        params: { shipmentId: sh.publicId },
        body: { uploadId: (await upload(sLogistics, "shipment_document")).id, kind: "bl" },
      });
      expect(bl.status).toBe(201);
      const pi = (await addDoc(o.publicId, (await upload()).id)).body;
      await unlockOk(o.publicId, pi.id);
      await unlockOk(o.publicId, bl.body.id);
      // Logistics has no `supplier.orders.update`: a PI on the order is 403 missing_permission.
      const pi403 = await del(o.publicId, pi.id, sLogistics);
      expect(pi403.status).toBe(403);
      expect(pi403.body.error.details.reason).toBe("missing_permission");
      // Replacing a shipment document takes a `shipment_document` upload.
      const wrong = await replace(o.publicId, bl.body.id, (await upload(sLogistics, "order_document")).id, sLogistics);
      expect(wrong.status).toBe(422);
      expect((await del(o.publicId, bl.body.id, sLogistics)).status).toBe(204);
      expect(await audits(sh.id)).toEqual(["shipment.document_added", "shipment.document_deleted"]);
      expect((await buyerList(o.publicId)).items.map((d) => d.id)).toEqual([pi.id]);
    });
  });

  it("another supplier, a document of another order and the buyer can't delete or replace (404 / 403); nothing changes", async () => {
    const o = await order();
    const other = await order();
    await withFlag(LOCKS, true, async () => {
      const d = (await addDoc(o.publicId, (await upload()).id)).body;
      const elsewhere = (await addDoc(other.publicId, (await upload()).id)).body;
      await unlockOk(o.publicId, d.id);
      await unlockOk(other.publicId, elsewhere.id);
      expect((await del(o.publicId, d.id, otherOwner)).status).toBe(404);
      expect((await replace(o.publicId, d.id, (await upload(otherOwner)).id, otherOwner)).status).toBe(404);
      expect((await del(o.publicId, elsewhere.id)).status).toBe(404);
      expect((await del(o.publicId, "not-a-uuid")).status).toBe(404);
      for (const r of [await del(o.publicId, d.id, buyerOwner), await replace(o.publicId, d.id, (await upload()).id, buyerOwner)]) {
        expect(r.status).toBe(403);
      }
      expect(await db.document.count({ where: { id: { in: [d.id, elsewhere.id] }, deletedAt: null, locked: false } })).toBe(2);
    });
  });
});
