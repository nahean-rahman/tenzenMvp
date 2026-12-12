// T4-17: the order thread (ORD-09/10, SORD-11/12) and order / shipment documents (SORD-08, SSHP-07, ORD-11, ORD-12 zip,
// with FF_ORDER_DOCUMENT_LOCKS off; AORD-09 and the locks are in order-document-locks.api.test.ts) against the real routes and database, plus the UPL-01 / UPL-05 order
// purposes they attach: kind → key rule per supplier role, cross-company 404s on orders, documents and files (through
// UPL-05), upload ownership / purpose / in-use rules, 20 MB and type limits, zip contents, audit rows (BR-GEN-07) and
// `document_uploaded` timeline rows. Every test builds its own orders, so the file is order-independent.
import { randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  buyerOrderSchema,
  orderDocumentListSchema,
  orderDocumentSchema,
  orderMessagePageSchema,
  orderMessageResultSchema,
  supplierOrderSchema,
  type FlagKey,
  type MembershipRole,
} from "@tenzen/shared";
import { GET as buyerMessages, POST as buyerPost } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/messages/route";
import { GET as supplierMessages, POST as supplierPost } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/messages/route";
import { GET as buyerDocs } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/documents/route";
import { GET as archive } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/documents/archive/route";
import { GET as buyerOrder } from "../../apps/web/src/app/api/v1/buyer/orders/[orderId]/route";
import { POST as addOrderDoc } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/documents/route";
import { GET as supplierOrder } from "../../apps/web/src/app/api/v1/supplier/orders/[orderId]/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { POST as addShipmentDoc } from "../../apps/web/src/app/api/v1/supplier/shipments/[shipmentId]/documents/route";
import { POST as intent } from "../../apps/web/src/app/api/v1/uploads/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { POST as startImp } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { POST as unlockDocs } from "../../apps/web/src/app/api/v1/admin/orders/[orderId]/unlock-documents/route";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { localDriver } from "../../apps/web/src/server/storage";
import { Jar, call, createUser, db, freshIp, signIn, uniqueEmail, type Json } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";
import { withFlag } from "./_products";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

type Member = { id: string; jar: Jar };
const SUPPLIER_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;

// ---- world ----------------------------------------------------------------------------------------------------------
let buyerA: { id: string; name: string };
let buyerB: { id: string };
const a = {} as Record<"owner" | "manager" | "viewer", Member>;
let bOwner: Member;
let S: { id: string };
let S2: { id: string };
const s = {} as Record<(typeof SUPPLIER_ROLES)[number], Member>;
let s2Owner: Member;
let ops: Member;

async function supplierCo(status: "active" | "suspended" = "active") {
  const tag = randomUUID().slice(0, 8);
  return db.supplierCompany.create({
    data: { id: randomUUID(), legalName: `OMD ${tag} Ltd (fictional)`, brandName: `OMD ${tag}`, slug: `omd-${tag}`, companyType: "manufacturer", status, verificationLevel: "verified" },
  });
}
async function supplierMember(companyId: string, role: MembershipRole): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`omd-${role}`), name: `Supplier ${role}` });
  await db.membership.create({ data: { userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, jar };
}

beforeAll(async () => {
  buyerA = await makeBuyerCompany(randomUUID().slice(0, 8));
  buyerB = await makeBuyerCompany(randomUUID().slice(0, 8));
  for (const role of ["owner", "manager", "viewer"] as const) a[role] = await buyerMemberOf(buyerA.id, role, `omd-a-${role}`);
  bOwner = await buyerMemberOf(buyerB.id, "owner", "omd-b-owner");
  S = await supplierCo();
  S2 = await supplierCo();
  for (const role of SUPPLIER_ROLES) s[role] = await supplierMember(S.id, role);
  s2Owner = await supplierMember(S2.id, "owner");
  ops = await staffWith2fa(["operations"], "omd-ops");
});

async function order(status: string, over: Record<string, unknown> = {}) {
  return db.order.create({
    data: {
      buyerCompanyId: buyerA.id,
      supplierId: S.id,
      createdById: a.owner.id,
      placedByUserId: a.owner.id,
      status: status as never,
      subtotalMinor: 100_000n,
      totalMinor: 100_000n,
      currency: "USD",
      submittedAt: status === "draft" ? null : new Date(),
      acceptanceDeadline: status === "draft" ? null : new Date(Date.now() + 5 * 86_400_000),
      items: { create: [{ position: 0, name: "Jute bags (fictional)", quantity: 1000, unit: "pieces", unitPriceMinor: 100n, lineTotalMinor: 100_000n }] },
      ...over,
    },
  });
}
async function upload(ownerId: string, purpose: string, company: { kind: "buyer" | "supplier"; id: string } | null, o: { status?: string; mime?: string; name?: string; bytes?: Uint8Array } = {}) {
  const id = randomUUID();
  const storageKey = `private/${purpose}/${id}`;
  const f = await db.fileObject.create({
    data: {
      id,
      storageKey,
      driver: "local",
      visibility: "private",
      mime: o.mime ?? "application/pdf",
      sizeBytes: o.bytes?.length ?? 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: o.name ?? "invoice.pdf",
      purpose,
      status: o.status ?? "ready",
      ownerId,
      companyKind: company?.kind ?? null,
      companyId: company?.id ?? null,
    },
  });
  if (o.bytes) await localDriver.write({ id, storageKey, access: "private" }, o.bytes);
  return f;
}
const supUpload = (m: Member, purpose = "order_document", o: Parameters<typeof upload>[3] = {}) => upload(m.id, purpose, { kind: "supplier", id: S.id }, o);
const buyUpload = (m: Member, purpose = "order_message_attachment", o: Parameters<typeof upload>[3] = {}) => upload(m.id, purpose, { kind: "buyer", id: buyerA.id }, o);

async function req(handler: Parameters<typeof call>[0], path: string, o: Parameters<typeof call>[2] = {}) {
  const res = await call(handler, path, o);
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) return { status: res.status, headers: res.headers, body: (await res.json()) as Json, bytes: null };
  return { status: res.status, headers: res.headers, body: null as unknown as Json, bytes: Buffer.from(await res.arrayBuffer()) };
}
const bPath = (id: string, tail: string) => `/api/v1/buyer/orders/${id}${tail}`;
const sPath = (id: string, tail: string) => `/api/v1/supplier/orders/${id}${tail}`;
const audits = async (entityId: string) => (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((x) => x.action);
const readFile = (m: Member, fileId: string) => call(content, `/api/v1/uploads/${fileId}/content`, { jar: m.jar, params: { uploadId: fileId } });
const allowed = (status: number) => status === 302 || status === 200 || status === 307;
/** AORD-09 (FF_ORDER_DOCUMENT_LOCKS on, B-85 approved D-31): Operations unlock, which allows one newer upload per kind. */
async function unlockOrderDocs(orderPublicId: string) {
  const r = await req(unlockDocs, `/api/v1/admin/orders/${orderPublicId}/unlock-documents`, { jar: ops.jar, params: { orderId: orderPublicId }, body: { reason: "Supplier sends a corrected version" } });
  expect(r.status).toBe(200);
}

/** Entry names and contents of a zip (central directory). */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const lName = buf.readUInt16LE(local + 26);
    const lExtra = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lName + lExtra, local + 30 + lName + lExtra + csize);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---- Order thread ---------------------------------------------------------------------------------------------------
describe("ORD-09/10 and SORD-11/12 order thread", () => {
  it("buyer posts with an attachment; both sides read it with names (D5); audit order.message_sent; no notice; UPL-05 cross-company 404", async () => {
    const o = await order("processing");
    const f = await buyUpload(a.manager);
    const r = await req(buyerPost, bPath(o.publicId, "/messages"), { jar: a.manager.jar, params: { orderId: o.publicId }, body: { body: "Please add our logo to the cartons.", attachmentUploadIds: [f.id] }, headers: { "idempotency-key": randomUUID() } });
    expect(r.status).toBe(201);
    const m = orderMessageResultSchema.parse(r.body).message;
    expect(m).toMatchObject({ side: "buyer", kind: "message", isMine: true, sender: { id: a.manager.id, companyName: buyerA.name }, attachments: [{ uploadId: f.id, contentUrl: `/api/v1/uploads/${f.id}/content` }] });
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f.id } })).toMatchObject({ status: "attached", attachedType: "Message", attachedId: m.id });
    expect(await audits(o.id)).toEqual(["order.message_sent"]);
    expect(await db.notification.count({ where: { data: { path: ["orderId"], equals: o.publicId } } })).toBe(0);
    const sup = orderMessagePageSchema.parse((await req(supplierMessages, sPath(o.publicId, "/messages"), { jar: s.viewer.jar, params: { orderId: o.publicId } })).body);
    expect(sup.items).toHaveLength(1);
    expect(sup.items[0]).toMatchObject({ side: "buyer", isMine: false, sender: { name: "Buyer omd-a-manager", companyName: buyerA.name } });
    const view = orderMessagePageSchema.parse((await req(buyerMessages, bPath(o.publicId, "/messages"), { jar: a.viewer.jar, params: { orderId: o.publicId } })).body);
    expect(view.items[0]!.isMine).toBe(false);
    // UPL-05: the parties read the file; another buyer and another supplier get 404.
    expect(allowed((await readFile(s.logistics, f.id)).status)).toBe(true);
    expect(allowed((await readFile(a.viewer, f.id)).status)).toBe(true);
    expect((await readFile(bOwner, f.id)).status).toBe(404);
    expect((await readFile(s2Owner, f.id)).status).toBe(404);
  });

  it("supplier owner / manager / sales post (201); logistics, finance and viewer 403; buyer viewer 403; impersonation 403", async () => {
    const o = await order("accepted");
    for (const role of ["owner", "manager", "sales"] as const) {
      const r = await req(supplierPost, sPath(o.publicId, "/messages"), { jar: s[role].jar, params: { orderId: o.publicId }, body: { body: `Update from ${role}` } });
      expect(r.status).toBe(201);
      expect(r.body.message).toMatchObject({ side: "supplier", isMine: true });
    }
    for (const role of ["logistics", "finance", "viewer"] as const) {
      expect((await req(supplierPost, sPath(o.publicId, "/messages"), { jar: s[role].jar, params: { orderId: o.publicId }, body: { body: "x" } })).status).toBe(403);
    }
    expect((await req(buyerPost, bPath(o.publicId, "/messages"), { jar: a.viewer.jar, params: { orderId: o.publicId }, body: { body: "x" } })).status).toBe(403);
    const admin = await staffWith2fa(["super_admin"], `omd-imp-${randomUUID().slice(0, 4)}`);
    expect((await call(startImp, "/api/v1/admin/impersonation", { jar: admin.jar, body: { targetUserId: a.owner.id, reason: "Fictional support case" } })).status).toBe(201);
    const imp = await req(buyerPost, bPath(o.publicId, "/messages"), { jar: admin.jar, params: { orderId: o.publicId }, body: { body: "x" } });
    expect(imp.status).toBe(403);
    expect(imp.body.error.details.reason).toBe("impersonation_read_only");
    expect((await audits(o.id)).filter((x) => x === "order.message_sent")).toHaveLength(3);
  });

  it("cross-company 404 both ways; a buyer's cart Draft: empty thread, post 409 (message), supplier 404; terminal orders stay open", async () => {
    const o = await order("processing");
    expect((await req(buyerMessages, bPath(o.publicId, "/messages"), { jar: bOwner.jar, params: { orderId: o.publicId } })).status).toBe(404);
    expect((await req(buyerPost, bPath(o.publicId, "/messages"), { jar: bOwner.jar, params: { orderId: o.publicId }, body: { body: "x" } })).status).toBe(404);
    expect((await req(supplierMessages, sPath(o.publicId, "/messages"), { jar: s2Owner.jar, params: { orderId: o.publicId } })).status).toBe(404);
    expect((await req(supplierPost, sPath(o.publicId, "/messages"), { jar: s2Owner.jar, params: { orderId: o.publicId }, body: { body: "x" } })).status).toBe(404);
    expect((await req(buyerMessages, bPath("ORD-1", "/messages"), { jar: a.owner.jar, params: { orderId: "ORD-1" } })).status).toBe(404);
    const cart = await order("draft");
    expect((await req(buyerMessages, bPath(cart.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: cart.publicId } })).body).toEqual({ items: [], nextCursor: null });
    const post = await req(buyerPost, bPath(cart.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: cart.publicId }, body: { body: "x" } });
    expect(post.status).toBe(409);
    expect(post.body.error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "message" });
    expect((await req(supplierMessages, sPath(cart.publicId, "/messages"), { jar: s.owner.jar, params: { orderId: cart.publicId } })).status).toBe(404);
    for (const status of ["completed", "cancelled"]) {
      const t = await order(status);
      expect((await req(buyerPost, bPath(t.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: t.publicId }, body: { body: "Thanks" } })).status).toBe(201);
    }
  });

  it("attachments: another purpose or user 422 invalid_upload on the index, pending 422, attached elsewhere 409; nothing written", async () => {
    const o = await order("processing");
    const wrong = await buyUpload(a.owner, "order_document");
    const r = await req(buyerPost, bPath(o.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: o.publicId }, body: { body: "x", attachmentUploadIds: [wrong.id] } });
    expect(r.status).toBe(422);
    expect(r.body.error.details.issues[0]).toMatchObject({ path: "attachmentUploadIds.0", code: "invalid_upload" });
    const mine = await buyUpload(a.owner);
    const theirs = await buyUpload(a.manager);
    expect((await req(buyerPost, bPath(o.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: o.publicId }, body: { body: "x", attachmentUploadIds: [mine.id, theirs.id] } })).body.error.details.issues[0].path).toBe("attachmentUploadIds.1");
    const pending = await buyUpload(a.owner, "order_message_attachment", { status: "pending" });
    expect((await req(buyerPost, bPath(o.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: o.publicId }, body: { body: "x", attachmentUploadIds: [pending.id] } })).status).toBe(422);
    const used = await buyUpload(a.owner, "order_message_attachment", { status: "attached" });
    expect((await req(buyerPost, bPath(o.publicId, "/messages"), { jar: a.owner.jar, params: { orderId: o.publicId }, body: { body: "x", attachmentUploadIds: [used.id] } })).status).toBe(409);
    expect(await db.message.count({ where: { threadType: "order", threadId: o.id } })).toBe(0);
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe("ready");
  });

  it("pages newest first (items oldest first within a page); a change request (SORD-05) reads as kind change_request", async () => {
    const o = await order("pending_supplier_acceptance");
    const base = Date.now() - 60_000;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      // SORD-05 stores a change request as `messages.kind = change_request` (null reads as `message`).
      const m = await db.message.create({
        data: { threadType: "order", threadId: o.id, senderId: i === 1 ? s.owner.id : a.owner.id, body: `m${i}`, kind: i === 1 ? "change_request" : null, createdAt: new Date(base + i * 1000) },
      });
      ids.push(m.id);
    }
    // A crafted internal row never shows (order threads have no internal notes).
    await db.message.create({ data: { threadType: "order", threadId: o.id, senderId: s.owner.id, body: "hidden", isInternal: true } });
    const p1 = orderMessagePageSchema.parse((await req(buyerMessages, bPath(o.publicId, "/messages?limit=2"), { jar: a.owner.jar, params: { orderId: o.publicId } })).body);
    expect(p1.items.map((m) => m.body)).toEqual(["m1", "m2"]);
    expect(p1.items[0]).toMatchObject({ side: "supplier", kind: "change_request" });
    expect(p1.items[1]).toMatchObject({ kind: "message" });
    const p2 = await req(buyerMessages, bPath(o.publicId, `/messages?limit=2&cursor=${p1.nextCursor}`), { jar: a.owner.jar, params: { orderId: o.publicId } });
    expect(p2.body.items.map((m: Json) => m.body)).toEqual(["m0"]);
    expect(p2.body.nextCursor).toBeNull();
  });

  it("BR-SUP-04: FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS on (B-25 approved D-31) refuses a not-yet-accepted order with 409; a suspended supplier keeps messaging with the flags off (production)", async () => {
    const sus = await supplierCo("suspended");
    const owner = await supplierMember(sus.id, "owner");
    const pending = await order("pending_supplier_acceptance", { supplierId: sus.id });
    const accepted = await order("accepted", { supplierId: sus.id });
    // Off branch (production keeps FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS and FF_SUSPENDED_SUPPLIER_ORDERS off).
    await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS" as FlagKey, false, async () => {
      await withFlag("FF_SUSPENDED_SUPPLIER_ORDERS" as FlagKey, false, async () => {
        expect((await req(supplierPost, sPath(pending.publicId, "/messages"), { jar: owner.jar, params: { orderId: pending.publicId }, body: { body: "Still here" } })).status).toBe(201);
      });
    });
    // Approved default (on outside production): limited access from Accepted only.
    const r = await req(supplierPost, sPath(pending.publicId, "/messages"), { jar: owner.jar, params: { orderId: pending.publicId }, body: { body: "x" } });
    expect(r.status).toBe(409);
    expect(r.body.error.details.reason).toBe("supplier_suspended");
    expect((await req(supplierPost, sPath(accepted.publicId, "/messages"), { jar: owner.jar, params: { orderId: accepted.publicId }, body: { body: "Shipping soon" } })).status).toBe(201);
  });
});

// ---- Documents ------------------------------------------------------------------------------------------------------
async function addDoc(m: Member, orderPublicId: string, body: Json) {
  return req(addOrderDoc, sPath(orderPublicId, "/documents"), { jar: m.jar, params: { orderId: orderPublicId }, body });
}

describe("SORD-08 order documents (kind → key rule) and ORD-11 list", () => {
  it("uploads versions: the newest of a kind is current; audit order.document_added + document_uploaded timeline; buyer lists them", async () => {
    const o = await order("accepted");
    const f1 = await supUpload(s.owner);
    const r1 = await addDoc(s.owner, o.publicId, { uploadId: f1.id, kind: "pi" });
    expect(r1.status).toBe(201);
    const d1 = orderDocumentSchema.parse(r1.body);
    expect(d1).toMatchObject({ kind: "pi", attachedTo: "order", current: true, uploadedBy: { kind: "supplier" }, contentUrl: `/api/v1/uploads/${f1.id}/content` });
    // FF_ORDER_DOCUMENT_LOCKS on (B-85 approved D-31): an uploaded document is locked; the next upload of the kind needs
    // an Operations unlock first (the off branch, no locks, is covered in order-document-locks.api.test.ts).
    expect(d1.locked).toBe(true);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: f1.id } })).toMatchObject({ status: "attached", attachedType: "Document", attachedId: d1.id });
    const f2 = await supUpload(s.sales);
    await unlockOrderDocs(o.publicId);
    const d2 = (await addDoc(s.sales, o.publicId, { uploadId: f2.id, kind: "pi" })).body;
    expect(d2.current).toBe(true);
    expect(await db.document.findUniqueOrThrow({ where: { id: d2.id } })).toMatchObject({ version: 2, supersedesId: d1.id, locked: true });
    expect(await audits(o.id)).toEqual(["order.document_added", "order.documents_unlocked", "order.document_added"]);
    const events = await db.orderEvent.findMany({ where: { orderId: o.id, kind: "document_uploaded" } });
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.visibility === "parties")).toBe(true);
    const list = orderDocumentListSchema.parse((await req(buyerDocs, bPath(o.publicId, "/documents"), { jar: a.viewer.jar, params: { orderId: o.publicId } })).body);
    expect(list.items.map((d) => [d.id, d.current])).toEqual([[d2.id, true], [d1.id, false]]);
    expect(list).toMatchObject({ documentCount: 2, archiveUrl: `/api/v1/buyer/orders/${o.publicId}/documents/archive` });
    const detail = buyerOrderSchema.parse((await req(buyerOrder, bPath(o.publicId, ""), { jar: a.owner.jar, params: { orderId: o.publicId } })).body);
    expect(detail.documentCount).toBe(2);
    expect(detail.timeline.filter((e) => e.kind === "document_uploaded")).toHaveLength(2);
    // UPL-05: buyer and order staff read; another buyer / supplier 404.
    expect(allowed((await readFile(a.viewer, f1.id)).status)).toBe(true);
    expect(allowed((await readFile(ops, f1.id)).status)).toBe(true);
    expect((await readFile(bOwner, f1.id)).status).toBe(404);
    expect((await readFile(s2Owner, f1.id)).status).toBe(404);
    expect((await req(buyerDocs, bPath(o.publicId, "/documents"), { jar: bOwner.jar, params: { orderId: o.publicId } })).status).toBe(404);
  });

  it("kind → key: pi/ci/inspection need orders.update, packing_list/bl/awb/coo need shipments.write, other either; else 403 fields [kind]", async () => {
    const o = await order("processing");
    const cases: [keyof typeof s, string, number][] = [
      ["sales", "pi", 201],
      ["sales", "inspection", 201],
      ["sales", "bl", 403],
      ["logistics", "awb", 201],
      ["logistics", "coo", 201],
      ["logistics", "ci", 403],
      ["logistics", "other", 201],
      ["manager", "packing_list", 201],
      ["finance", "other", 403],
      ["viewer", "pi", 403],
    ];
    for (const [role, kind, expected] of cases) {
      const f = await supUpload(s[role]);
      const r = await addDoc(s[role], o.publicId, { uploadId: f.id, kind, ...(kind === "other" ? { label: "Phytosanitary certificate" } : {}) });
      expect([role, kind, r.status]).toEqual([role, kind, expected]);
      if (expected === 403) expect(r.body.error.details).toMatchObject({ reason: "missing_permission", fields: ["kind"] });
    }
    const f = await supUpload(s.owner);
    expect((await addDoc(s.owner, o.publicId, { uploadId: f.id, kind: "other" })).status).toBe(422);
    expect((await addDoc(bOwner, o.publicId, { uploadId: f.id, kind: "pi" })).status).toBe(403);
    expect((await addDoc(s2Owner, o.publicId, { uploadId: f.id, kind: "pi" })).status).toBe(404);
  });

  it("409 before Accepted and on Cancelled / Rejected; 422 wrong purpose or someone else's upload; 409 upload in use", async () => {
    // A Convert-to-order Draft (D7) is readable by the supplier but not yet writable for documents.
    const inquiry = await db.inquiry.create({ data: { buyerCompanyId: buyerA.id, supplierId: S.id, createdById: a.owner.id, status: "converted_order" } });
    for (const status of ["draft", "pending_supplier_acceptance", "cancelled", "rejected"]) {
      const o = await order(status, status === "draft" ? { inquiryId: inquiry.id } : status === "rejected" ? { rejectReason: "Out of capacity", rejectedAt: new Date() } : {});
      const f = await supUpload(s.owner);
      const r = await addDoc(s.owner, o.publicId, { uploadId: f.id, kind: "pi" });
      expect(r.status).toBe(409);
      expect(r.body.error.details).toMatchObject({ reason: "invalid_state_transition", attemptedAction: "upload_document" });
    }
    const o = await order("completed");
    const shipPurpose = await supUpload(s.owner, "shipment_document");
    expect((await addDoc(s.owner, o.publicId, { uploadId: shipPurpose.id, kind: "pi" })).body.error.details.issues[0]).toMatchObject({ path: "uploadId", code: "invalid_upload" });
    const managers = await supUpload(s.manager);
    expect((await addDoc(s.owner, o.publicId, { uploadId: managers.id, kind: "pi" })).status).toBe(422);
    const used = await supUpload(s.owner, "order_document", { status: "attached" });
    expect((await addDoc(s.owner, o.publicId, { uploadId: used.id, kind: "pi" })).status).toBe(409);
    expect(await db.document.count({ where: { ownerType: "order", ownerId: o.id } })).toBe(0);
  });
});

describe("T4-35b: SORD-02 document list and Logistics uploads of shipping documents", () => {
  const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
  /** UPL-01 intent → local PUT → UPL-02 complete, as the browser does; returns the intent status and the upload id. */
  async function uploadVia(m: Member, purpose = "order_document") {
    const i = await req(intent, "/api/v1/uploads", { jar: m.jar, body: { purpose, fileName: "packing-list.pdf", contentType: "application/pdf", sizeBytes: PDF.byteLength } });
    if (i.status !== 201) return { status: i.status, id: null };
    const id = i.body.uploadId as string;
    const put = await call(localPut, i.body.uploadUrl as string, {
      method: "PUT",
      params: { uploadId: id },
      rawBody: Uint8Array.from(PDF).buffer,
      origin: null,
      headers: { authorization: `Bearer ${i.body.clientToken as string}`, "content-type": "application/pdf" },
    });
    expect(put.status).toBe(200);
    expect((await call(complete, `/api/v1/uploads/${id}/complete`, { jar: m.jar, body: {}, params: { uploadId: id } })).status).toBe(200);
    return { status: 201, id };
  }
  const detail = async (m: Member, id: string) => req(supplierOrder, sPath(id, ""), { jar: m.jar, params: { orderId: id } });

  it("UPL-01 order_document: logistics (shipments.write) and sales (orders.update) may upload; finance and viewer 403; buyer and staff keys unchanged", async () => {
    for (const role of ["owner", "manager", "sales", "logistics"] as const) expect([role, (await uploadVia(s[role])).status]).toEqual([role, 201]);
    for (const role of ["finance", "viewer"] as const) {
      const r = await req(intent, "/api/v1/uploads", { jar: s[role].jar, body: { purpose: "order_document", fileName: "a.pdf", contentType: "application/pdf", sizeBytes: 1000 } });
      expect([role, r.status, r.body.error.details.reason]).toEqual([role, 403, "missing_permission"]);
    }
    // Order message files keep supplier.orders.update only: logistics cannot message the buyer (SORD-12).
    expect((await req(intent, "/api/v1/uploads", { jar: s.logistics.jar, body: { purpose: "order_message_attachment", fileName: "a.pdf", contentType: "application/pdf", sizeBytes: 1000 } })).status).toBe(403);
    expect((await req(intent, "/api/v1/uploads", { jar: a.viewer.jar, body: { purpose: "order_document", fileName: "a.pdf", contentType: "application/pdf", sizeBytes: 1000 } })).status).toBe(403);
  });

  it("logistics uploads a packing list end to end and SORD-02 lists it with download; a PI stays 403; ownership holds", async () => {
    const o = await order("processing");
    const before = supplierOrderSchema.parse((await detail(s.logistics, o.publicId)).body);
    expect(before.documents).toEqual([]);
    expect(before.documentCount).toBe(0);
    expect(before.actions.uploadDocument).toBe(true);
    expect(before.actions.uploadableKinds).toEqual(["packing_list", "bl", "awb", "coo", "other"]);

    const up = await uploadVia(s.logistics);
    const added = await addDoc(s.logistics, o.publicId, { uploadId: up.id!, kind: "packing_list" });
    expect(added.status).toBe(201);
    expect(await audits(o.id)).toContain("order.document_added");
    // The kind → key rule still applies at attach time: a PI from logistics is 403, nothing attached.
    const pi = await uploadVia(s.logistics);
    const refused = await addDoc(s.logistics, o.publicId, { uploadId: pi.id!, kind: "pi" });
    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toMatchObject({ reason: "missing_permission", fields: ["kind"] });
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: pi.id! } })).status).toBe("ready");
    // Ownership: a teammate's upload, or one from another supplier company, is never attachable (422 / 404).
    const salesFile = await uploadVia(s.sales);
    expect((await addDoc(s.logistics, o.publicId, { uploadId: salesFile.id!, kind: "bl" })).status).toBe(422);
    expect((await addDoc(s2Owner, o.publicId, { uploadId: up.id!, kind: "bl" })).status).toBe(404);

    // SORD-02 lists the document for every supplier role, newest first, with the UPL-05 path that downloads it.
    const owner = await uploadVia(s.owner);
    const piDoc = orderDocumentSchema.parse((await addDoc(s.owner, o.publicId, { uploadId: owner.id!, kind: "pi" })).body);
    for (const role of ["owner", "logistics", "finance", "viewer"] as const) {
      const d = supplierOrderSchema.parse((await detail(s[role], o.publicId)).body);
      expect([role, d.documentCount]).toEqual([role, 2]);
      expect(d.documents.map((x) => [x.kind, x.current, x.attachedTo])).toEqual([
        ["pi", true, "order"],
        ["packing_list", true, "order"],
      ]);
      expect(d.documents[0]).toMatchObject({ id: piDoc.id, contentUrl: `/api/v1/uploads/${owner.id}/content`, uploadedBy: { kind: "supplier" }, fileName: "packing-list.pdf" });
    }
    expect(allowed((await readFile(s.logistics, up.id!)).status)).toBe(true);
    expect(allowed((await readFile(s.viewer, owner.id!)).status)).toBe(true);
    expect((await readFile(s2Owner, up.id!)).status).toBe(404);
    // The buyer's ORD-11 lists the same documents.
    const list = orderDocumentListSchema.parse((await req(buyerDocs, bPath(o.publicId, "/documents"), { jar: a.owner.jar, params: { orderId: o.publicId } })).body);
    expect(list.items.map((x) => x.id)).toEqual((supplierOrderSchema.parse((await detail(s.owner, o.publicId)).body)).documents.map((x) => x.id));
    // Another supplier company still gets 404 on the order (no document leaks).
    expect((await detail(s2Owner, o.publicId)).status).toBe(404);
  });

  it("SORD-02 documents include the shipment's documents (attachedTo shipment) and exclude deleted ones", async () => {
    const o = await order("ready_for_shipment");
    const shipment = await db.shipment.create({ data: { orderId: o.id, method: "air", status: "ready" } });
    const f = await uploadVia(s.logistics, "shipment_document");
    expect((await req(addShipmentDoc, `/api/v1/supplier/shipments/${shipment.publicId}/documents`, { jar: s.logistics.jar, params: { shipmentId: shipment.publicId }, body: { uploadId: f.id, kind: "awb" } })).status).toBe(201);
    const gone = await supUpload(s.owner);
    const dead = (await addDoc(s.owner, o.publicId, { uploadId: gone.id, kind: "ci" })).body;
    await db.document.update({ where: { id: dead.id }, data: { deletedAt: new Date() } });
    const d = supplierOrderSchema.parse((await detail(s.owner, o.publicId)).body);
    expect(d.documents.map((x) => [x.kind, x.attachedTo, x.shipmentId])).toEqual([["awb", "shipment", shipment.publicId]]);
    expect(d.documentCount).toBe(1);
  });
});

describe("SSHP-07 shipment documents", () => {
  it("logistics uploads a B/L on the shipment (audit shipment.document_added); pi 422; sales 403; other supplier 404; buyer sees it in ORD-11", async () => {
    const o = await order("shipped");
    const sh = await db.shipment.create({ data: { orderId: o.id, method: "sea_fcl", status: "departed", trackingNumber: "MSKU1234567" } });
    const path = `/api/v1/supplier/shipments/${sh.publicId}/documents`;
    const f = await supUpload(s.logistics, "shipment_document");
    const r = await req(addShipmentDoc, path, { jar: s.logistics.jar, params: { shipmentId: sh.publicId }, body: { uploadId: f.id, kind: "bl" } });
    expect(r.status).toBe(201);
    expect(orderDocumentSchema.parse(r.body)).toMatchObject({ kind: "bl", attachedTo: "shipment", shipmentId: sh.publicId, current: true });
    expect(await audits(sh.id)).toEqual(["shipment.document_added"]);
    expect(await db.orderEvent.count({ where: { orderId: o.id, shipmentId: sh.id, kind: "document_uploaded" } })).toBe(1);
    const pi = await supUpload(s.logistics, "shipment_document");
    expect((await req(addShipmentDoc, path, { jar: s.logistics.jar, params: { shipmentId: sh.publicId }, body: { uploadId: pi.id, kind: "pi" } })).status).toBe(422);
    const orderPurpose = await supUpload(s.logistics, "order_document");
    expect((await req(addShipmentDoc, path, { jar: s.logistics.jar, params: { shipmentId: sh.publicId }, body: { uploadId: orderPurpose.id, kind: "awb" } })).status).toBe(422);
    expect((await req(addShipmentDoc, path, { jar: s.sales.jar, params: { shipmentId: sh.publicId }, body: { uploadId: pi.id, kind: "bl" } })).status).toBe(403);
    expect((await req(addShipmentDoc, path, { jar: s2Owner.jar, params: { shipmentId: sh.publicId }, body: { uploadId: pi.id, kind: "bl" } })).status).toBe(404);
    expect((await req(addShipmentDoc, "/api/v1/supplier/shipments/SHP-x/documents", { jar: s.owner.jar, params: { shipmentId: "SHP-x" }, body: { uploadId: pi.id, kind: "bl" } })).status).toBe(404);
    const list = (await req(buyerDocs, bPath(o.publicId, "/documents"), { jar: a.owner.jar, params: { orderId: o.publicId } })).body;
    expect(list.items).toEqual([expect.objectContaining({ kind: "bl", attachedTo: "shipment", shipmentId: sh.publicId })]);
    expect(allowed((await readFile(a.owner, f.id)).status)).toBe(true);
    expect((await readFile(bOwner, f.id)).status).toBe(404);
  });
});

describe("ORD-12 documents zip", () => {
  it("streams the current version of every document as <kind>-<n>-<fileName> read from storage, one audit row; empty → 409 not_available; other company 404", async () => {
    const o = await order("delivered", { deliveredAt: new Date() });
    const sh = await db.shipment.create({ data: { orderId: o.id, method: "air", status: "delivered" } });
    const bytes = (t: string) => new TextEncoder().encode(`%PDF-1.4 fictional ${t}`);
    const pi1 = await supUpload(s.owner, "order_document", { name: "proforma.pdf", bytes: bytes("pi1") });
    const pi2 = await supUpload(s.owner, "order_document", { name: "proforma v2.pdf", bytes: bytes("pi2") });
    const awb = await supUpload(s.logistics, "shipment_document", { name: "awb/../x.pdf", bytes: bytes("awb") });
    expect((await addDoc(s.owner, o.publicId, { uploadId: pi1.id, kind: "pi" })).status).toBe(201);
    await unlockOrderDocs(o.publicId); // FF_ORDER_DOCUMENT_LOCKS on (B-85): pi1 is locked until Operations unlock
    expect((await addDoc(s.owner, o.publicId, { uploadId: pi2.id, kind: "pi" })).status).toBe(201);
    expect((await req(addShipmentDoc, `/api/v1/supplier/shipments/${sh.publicId}/documents`, { jar: s.logistics.jar, params: { shipmentId: sh.publicId }, body: { uploadId: awb.id, kind: "awb" } })).status).toBe(201);
    const r = await req(archive, bPath(o.publicId, "/documents/archive"), { jar: a.viewer.jar, params: { orderId: o.publicId } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/zip");
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="${o.publicId}-documents.zip"`);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const entries = unzip(r.bytes!);
    // Security M4 M-1 (T4-43): only current versions (pi2 supersedes pi1; pi1 stays downloadable through UPL-05).
    expect([...entries.keys()]).toEqual(["pi-1-proforma v2.pdf", "awb-1-awb_.._x.pdf"]);
    expect(entries.get("pi-1-proforma v2.pdf")!.toString()).toBe("%PDF-1.4 fictional pi2");
    // Security M4 M-2: one audit row per archive, naming the documents and files.
    const rows = await db.auditLog.findMany({ where: { entityId: o.id, action: "order.documents_downloaded" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: a.viewer.id, entityType: "Order", entityPublicId: o.publicId });
    expect((rows[0]!.metadata as { fileIds: string[] }).fileIds.sort()).toEqual([pi2.id, awb.id].sort());
    expect(rows[0]!.metadata).toMatchObject({ via: "buyer", count: 2 });
    expect((await req(archive, bPath(o.publicId, "/documents/archive"), { jar: bOwner.jar, params: { orderId: o.publicId } })).status).toBe(404);
    const empty = await order("accepted");
    const none = await req(archive, bPath(empty.publicId, "/documents/archive"), { jar: a.owner.jar, params: { orderId: empty.publicId } });
    expect(none.status).toBe(409);
    expect(none.body.error.details.reason).toBe("not_available");
    expect((await req(buyerDocs, bPath(empty.publicId, "/documents"), { jar: a.owner.jar, params: { orderId: empty.publicId } })).body).toEqual({ items: [], documentCount: 0, archiveUrl: null });
  });

  it("security M-1: more than 50 files or 200 MB → 422 not_available with the caps; nothing is read or audited", async () => {
    const tooMany = await order("accepted");
    const f = await supUpload(s.owner, "order_document", { name: "cert.pdf", bytes: new TextEncoder().encode("%PDF-1.4 fictional") });
    await db.document.createMany({
      data: Array.from({ length: 51 }, (_, i) => ({
        id: randomUUID(), ownerType: "order" as const, ownerId: tooMany.id, kind: "other" as const, label: `Certificate ${i}`,
        fileObjectId: f.id, fileName: `cert-${i}.pdf`, sizeBytes: 18, status: "approved" as const, uploadedById: s.owner.id,
      })),
    });
    const r1 = await req(archive, bPath(tooMany.publicId, "/documents/archive"), { jar: a.manager.jar, params: { orderId: tooMany.publicId } });
    expect(r1.status).toBe(422);
    expect(r1.body.error.details).toMatchObject({ reason: "not_available", fileCount: 51, maxFiles: 50, maxBytes: 209_715_200 });
    const tooBig = await order("accepted");
    const big = await supUpload(s.owner, "order_document", { name: "huge.pdf" });
    await db.fileObject.update({ where: { id: big.id }, data: { sizeBytes: 209_715_201 } });
    await db.document.create({
      data: { id: randomUUID(), ownerType: "order", ownerId: tooBig.id, kind: "pi", fileObjectId: big.id, fileName: "huge.pdf", sizeBytes: 209_715_201, status: "approved", uploadedById: s.owner.id },
    });
    const r2 = await req(archive, bPath(tooBig.publicId, "/documents/archive"), { jar: a.manager.jar, params: { orderId: tooBig.publicId } });
    expect(r2.status).toBe(422);
    expect(r2.body.error.details).toMatchObject({ reason: "not_available", fileCount: 1, totalBytes: 209_715_201 });
    expect(await audits(tooMany.id)).not.toContain("order.documents_downloaded");
    expect(await audits(tooBig.id)).not.toContain("order.documents_downloaded");
  });

  it("security M-2: a 'view as' download is audited with the staff member and the impersonation ids", async () => {
    const o = await order("accepted");
    const pi = await supUpload(s.owner, "order_document", { name: "pi.pdf", bytes: new TextEncoder().encode("%PDF-1.4 fictional view-as") });
    expect((await addDoc(s.owner, o.publicId, { uploadId: pi.id, kind: "pi" })).status).toBe(201);
    const admin = await staffWith2fa(["support"], `omd-zip-${randomUUID().slice(0, 4)}`);
    expect((await call(startImp, "/api/v1/admin/impersonation", { jar: admin.jar, body: { targetUserId: a.owner.id, reason: "Fictional support case" } })).status).toBe(201);
    const r = await req(archive, bPath(o.publicId, "/documents/archive"), { jar: admin.jar, params: { orderId: o.publicId } });
    expect(r.status).toBe(200);
    const [row] = await db.auditLog.findMany({ where: { entityId: o.id, action: "order.documents_downloaded" } });
    expect(row).toMatchObject({ actorId: admin.id });
    expect(row!.metadata).toMatchObject({ fileIds: [pi.id], viewingAsUserId: a.owner.id });
    expect((row!.metadata as { impersonationId?: string }).impersonationId).toBeTruthy();
  });
});

describe("UPL-01 order purposes: 20 MB and type limits (BR-FILE-02/03)", () => {
  it("order_document: PDF up to 20 MB accepted, 20 MB + 1 refused, text refused; delivery_photo images only; order_message_attachment XLSX", async () => {
    const asSupplier = (body: Json) => req(intent, "/api/v1/uploads", { jar: s.owner.jar, body });
    expect((await asSupplier({ purpose: "order_document", fileName: "pi.pdf", contentType: "application/pdf", sizeBytes: 20_971_520 })).status).toBe(201);
    expect((await asSupplier({ purpose: "order_document", fileName: "pi.pdf", contentType: "application/pdf", sizeBytes: 20_971_521 })).status).toBe(422);
    expect((await asSupplier({ purpose: "order_document", fileName: "pi.txt", contentType: "text/plain", sizeBytes: 100 })).status).toBe(422);
    expect((await asSupplier({ purpose: "shipment_document", fileName: "bl.pdf", contentType: "application/pdf", sizeBytes: 1000 })).status).toBe(201);
    const asBuyer = (body: Json) => req(intent, "/api/v1/uploads", { jar: a.owner.jar, body });
    expect((await asBuyer({ purpose: "delivery_photo", fileName: "p.jpg", contentType: "image/jpeg", sizeBytes: 1000 })).status).toBe(201);
    expect((await asBuyer({ purpose: "delivery_photo", fileName: "p.pdf", contentType: "application/pdf", sizeBytes: 1000 })).status).toBe(422);
    expect((await asBuyer({ purpose: "order_message_attachment", fileName: "list.xlsx", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: 1000 })).status).toBe(201);
    // Buyers may not upload shipment documents; viewers may not upload order message files.
    expect((await asBuyer({ purpose: "shipment_document", fileName: "bl.pdf", contentType: "application/pdf", sizeBytes: 1000 })).status).toBe(403);
    expect((await req(intent, "/api/v1/uploads", { jar: a.viewer.jar, body: { purpose: "order_message_attachment", fileName: "a.pdf", contentType: "application/pdf", sizeBytes: 1000 } })).status).toBe(403);
  });
});
