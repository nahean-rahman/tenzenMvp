// T4-17: AORD-09 unlock documents and the document locks of BR-ORD-34 (proposed, B-85, FF_ORDER_DOCUMENT_LOCKS):
// 404 while off and nothing locks; with the flag on uploads lock, a replacement is 409 `document_locked` until
// Operations unlock (audit `order.documents_unlocked`, staff-only timeline row), which allows one replacement.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { adminOrderSchema, buyerOrderSchema, type FlagKey } from "@tenzen/shared";
import { POST as addOrderDoc } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/documents/route";
import { POST as unlock } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/unlock-documents/route";
import { GET as buyerOrder } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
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
let ops: Member;
let support: Member;

beforeAll(async () => {
  buyerId = (await makeBuyerCompany(randomUUID().slice(0, 8))).id;
  buyerOwner = await buyerMemberOf(buyerId, "owner", "odl-owner");
  const tag = randomUUID().slice(0, 8);
  supplierId = (
    await db.supplierCompany.create({
      data: { legalName: `ODL ${tag} Ltd (fictional)`, slug: `odl-${tag}`, companyType: "manufacturer", status: "active", verificationLevel: "verified" },
    })
  ).id;
  sOwner = await memberOf(supplierId, "owner", "odl-sown");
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
async function upload() {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/order_document/${id}`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: "pi.pdf",
      purpose: "order_document",
      status: "ready",
      ownerId: sOwner.id,
      companyKind: "supplier",
      companyId: supplierId,
    },
  });
}
async function req(handler: Parameters<typeof call>[0], path: string, o: Parameters<typeof call>[2] = {}) {
  const res = await call(handler, path, o);
  return { status: res.status, body: (await res.json()) as Json };
}
const addDoc = (publicId: string, uploadId: string) =>
  req(addOrderDoc, `/api/v1/supplier/orders/${publicId}/documents`, { jar: sOwner.jar, params: { orderId: publicId }, body: { uploadId, kind: "pi" } });
const unlockPath = (publicId: string) => `/api/v1/admin/orders/${publicId}/unlock-documents`;
const unlockAction = async (m: Member, publicId: string) =>
  adminOrderSchema.parse((await req(adminOrder, `/api/v1/admin/orders/${publicId}`, { jar: m.jar, params: { orderId: publicId } })).body).actions.unlockDocuments;

describe("AORD-09 unlock documents and document locks (FF_ORDER_DOCUMENT_LOCKS, B-85 approved D-31)", () => {
  it("off branch (production keeps the flag off): 404, nothing locks", async () => {
    const o = await order();
    await withFlag("FF_ORDER_DOCUMENT_LOCKS" as FlagKey, false, async () => {
      expect((await addDoc(o.publicId, (await upload()).id)).body.locked).toBeUndefined();
      expect((await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { reason: "Supplier uploaded the wrong PI" } })).status).toBe(404);
    });
    expect(await db.document.count({ where: { ownerId: o.id, locked: true } })).toBe(0);
    // A locked row (crafted) does not show the action while the flag is off.
    await db.document.updateMany({ where: { ownerId: o.id }, data: { locked: true } });
    await withFlag("FF_ORDER_DOCUMENT_LOCKS" as FlagKey, false, async () => {
      expect(await unlockAction(ops, o.publicId)).toBe(false);
    });
  });

  it("flag on: uploads lock, a replacement is 409 document_locked until Ops unlock (audit + staff-only timeline), then one replacement", async () => {
    const o = await order();
    await withFlag("FF_ORDER_DOCUMENT_LOCKS" as FlagKey, true, async () => {
      const none = await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { reason: "Nothing to unlock yet" } });
      expect(none.status).toBe(409);
      expect(none.body.error.details.attemptedAction).toBe("unlock_documents");
      expect(await unlockAction(ops, o.publicId)).toBe(false);
      const d1 = (await addDoc(o.publicId, (await upload()).id)).body;
      expect(d1.locked).toBe(true);
      // actions.unlockDocuments: flag on, a locked document, and admin.orders.intervene (Operations yes, Support no).
      expect(await unlockAction(ops, o.publicId)).toBe(true);
      expect(await unlockAction(support, o.publicId)).toBe(false);
      const f2 = await upload();
      const blocked = await addDoc(o.publicId, f2.id);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.details.reason).toBe("document_locked");
      expect((await req(unlock, unlockPath(o.publicId), { jar: support.jar, params: { orderId: o.publicId }, body: { reason: "Wrong PI" } })).status).toBe(403);
      expect((await req(unlock, unlockPath(o.publicId), { jar: sOwner.jar, params: { orderId: o.publicId }, body: { reason: "Wrong PI" } })).status).toBe(403);
      const ok = await req(unlock, unlockPath(o.publicId), { jar: ops.jar, params: { orderId: o.publicId }, body: { reason: "Supplier uploaded the wrong PI" } });
      expect(ok.status).toBe(200);
      expect(adminOrderSchema.parse(ok.body)).toMatchObject({ id: o.publicId, actions: { unlockDocuments: false } });
      expect((await db.auditLog.findMany({ where: { entityId: o.id } })).map((x) => x.action)).toContain("order.documents_unlocked");
      expect(await db.document.findUniqueOrThrow({ where: { id: d1.id } })).toMatchObject({ locked: false, unlockReason: "Supplier uploaded the wrong PI", unlockedById: ops.id });
      expect(await db.orderEvent.findFirstOrThrow({ where: { orderId: o.id, kind: "documents_unlocked" } })).toMatchObject({ visibility: "staff" });
      const party = buyerOrderSchema.parse((await req(buyerOrder, `/api/v1/buyer/orders/${o.publicId}`, { jar: buyerOwner.jar, params: { orderId: o.publicId } })).body);
      expect(party.timeline.some((e) => e.kind === "documents_unlocked")).toBe(false);
      const replaced = await addDoc(o.publicId, f2.id);
      expect(replaced.status).toBe(201);
      expect(replaced.body).toMatchObject({ locked: true, current: true });
      expect((await addDoc(o.publicId, (await upload()).id)).status).toBe(409);
    });
  });
});
