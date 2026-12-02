// T4-17: order and shipment documents (BR-ORD-21; `documents.owner_type` `order` / `shipment`), one service for every
// side: SORD-08 (supplier uploads on the order, kind → key rule), SSHP-07 (supplier uploads on the shipment), ORD-11
// (buyer list), ORD-12 (buyer zip) and AORD-09 (Ops unlock, proposed B-85). Readers and the "current" rule come from
// order-access (`orderReadVia`, `orderDocumentsWhere`, `currentDocumentIds`); files are private and always served
// through UPL-05 (`order-access/files.ts`), never by a storage URL (BR-FILE-06).
//
// - Versions (B-85 off-behaviour): a new upload of a kind supersedes the current document of that kind on the same
//   owner (`version` + 1, `supersedes_id`); nothing is deleted, the newest of each chain is `current`.
// - FF_ORDER_DOCUMENT_LOCKS on (BR-ORD-34 proposed): documents lock on upload; replacing a locked document is 409
//   `document_locked` until Operations unlock the order's documents (AORD-09), which allows one replacement each
//   (the replacement is locked again).
// - Every upload writes audit `order.document_added` / `shipment.document_added` (BR-GEN-07) and a party-visible
//   `document_uploaded` timeline row. No notification.
import { crc32, deflateRawSync } from "node:zlib";
import type { DbOrTx } from "@tenzen/db";
import {
  InvalidTransitionError,
  can,
  type OrderDocumentKind,
  type PermissionKey,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { driverByName } from "../storage";
import {
  ORDER_STATUSES_FROM_ACCEPTED,
  assertOrderWriteAllowed,
  assertSupplierOrderWriteAllowed,
  buyerCanReadOrder,
  currentDocumentIds,
  orderAccessSelect,
  orderDocumentsWhere,
  supplierCanReadOrder,
  type OrderAccessRow,
} from "./order-access";
import { lockOrders, writeOrderEvent, type LockedOrder, type OrderCaller } from "./order-state";
import { assertOrderUploads, attachOrderUploads } from "./order-uploads";
import { STAFF_ACTOR_NAME } from "./order-views";
import { runTradeTransaction, type TradeContext } from "./trade-state";
import { refOf, uploadContentPath } from "./uploads";

/** SORD-08 kind → key rule (scope §3): order papers need `supplier.orders.update`, shipping papers `supplier.shipments.write`. */
export const ORDER_KEY_KINDS: readonly OrderDocumentKind[] = ["pi", "ci", "inspection"];
export const SHIPPING_KEY_KINDS: readonly OrderDocumentKind[] = ["packing_list", "bl", "awb", "coo"];
/** SSHP-07: kinds a shipment carries (`pi` and `inspection` belong on the order). */
export const SHIPMENT_DOCUMENT_KINDS: readonly OrderDocumentKind[] = ["bl", "awb", "packing_list", "coo", "ci", "other"];

/** The key(s) that may upload `kind` on an order (SORD-08). */
export function keysForOrderDocumentKind(kind: OrderDocumentKind): PermissionKey[] {
  if (ORDER_KEY_KINDS.includes(kind)) return ["supplier.orders.update"];
  if (SHIPPING_KEY_KINDS.includes(kind)) return ["supplier.shipments.write"];
  return ["supplier.orders.update", "supplier.shipments.write"];
}

type OrderRow = OrderAccessRow & { id: string; publicId: string };

/** Accepted through Completed (and an order held from one of them): documents may be added. */
function documentsWritable(o: Pick<LockedOrder, "status" | "onHoldFromStatus">): boolean {
  return ORDER_STATUSES_FROM_ACCEPTED.includes(o.status) || (o.status === "on_hold" && !!o.onHoldFromStatus && ORDER_STATUSES_FROM_ACCEPTED.includes(o.onHoldFromStatus));
}

// ---- DTO ------------------------------------------------------------------------------------------------------------
const docSelect = {
  id: true,
  ownerType: true,
  ownerId: true,
  kind: true,
  label: true,
  fileName: true,
  sizeBytes: true,
  fileObjectId: true,
  supersedesId: true,
  locked: true,
  uploadedById: true,
  createdAt: true,
  fileObject: { select: { mime: true, originalName: true, sizeBytes: true } },
} as const;

type DocRow = Awaited<ReturnType<typeof loadDocs>>[number];

async function loadDocs(client: DbOrTx, orderId: string, shipments: readonly { id: string; publicId: string }[]) {
  return client.document.findMany({
    where: orderDocumentsWhere(orderId, shipments.map((s) => s.id)),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: docSelect,
  });
}

/** components/schemas/OrderDocument list; `current` per replacement chain; uploaders named per side (D5). */
async function documentDtos(client: DbOrTx, order: Pick<OrderRow, "buyerCompanyId" | "supplierId">, docs: readonly DocRow[], shipments: readonly { id: string; publicId: string }[], locksOn: boolean) {
  const current = currentDocumentIds(docs);
  const userIds = [...new Set(docs.map((d) => d.uploadedById).filter((x): x is string => !!x))];
  const [users, memberships, supplier, buyer] = await Promise.all([
    userIds.length ? client.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    userIds.length
      ? client.membership.findMany({
          where: {
            userId: { in: userIds },
            OR: [
              { companyKind: "supplier", supplierCompanyId: order.supplierId },
              { companyKind: "buyer", buyerCompanyId: order.buyerCompanyId },
            ],
          },
          select: { userId: true, companyKind: true },
        })
      : [],
    client.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { legalName: true, brandName: true } }),
    client.buyerCompany.findUnique({ where: { id: order.buyerCompanyId }, select: { name: true } }),
  ]);
  const names = new Map(users.map((u) => [u.id, u.name]));
  const sides = new Map(memberships.map((m) => [m.userId, m.companyKind]));
  const shipmentIds = new Map(shipments.map((s) => [s.id, s.publicId]));
  const supplierName = supplier ? supplier.brandName?.trim() || supplier.legalName : null;
  return docs.map((d) => {
    const side = d.uploadedById ? sides.get(d.uploadedById) : undefined;
    const uploadedBy = !d.uploadedById
      ? { kind: "system" as const, name: "Tenzen" }
      : side === "supplier"
        ? { kind: "supplier" as const, name: names.get(d.uploadedById) ?? supplierName ?? "Supplier", companyName: supplierName }
        : side === "buyer"
          ? { kind: "buyer" as const, name: names.get(d.uploadedById) ?? buyer?.name ?? "Buyer", companyName: buyer?.name ?? null }
          : { kind: "staff" as const, name: STAFF_ACTOR_NAME };
    return {
      id: d.id,
      kind: d.kind as OrderDocumentKind,
      label: d.label,
      fileName: d.fileName ?? d.fileObject?.originalName ?? "document",
      contentType: d.fileObject?.mime ?? null,
      sizeBytes: d.sizeBytes ?? d.fileObject?.sizeBytes ?? null,
      contentUrl: d.fileObjectId ? uploadContentPath(d.fileObjectId) : "",
      attachedTo: d.ownerType === "shipment" ? ("shipment" as const) : ("order" as const),
      shipmentId: d.ownerType === "shipment" ? (shipmentIds.get(d.ownerId) ?? null) : null,
      uploadedBy,
      uploadedAt: d.createdAt.toISOString(),
      current: current.has(d.id),
      ...(locksOn ? { locked: d.locked } : {}),
    };
  });
}

// ---- Upload core (SORD-08, SSHP-07; SORD-06 PI can call it with its own lock) --------------------------------------
export interface DocumentAddInput {
  uploadId: string;
  kind: OrderDocumentKind;
  label?: string | null;
  /** Set for a shipment document (SSHP-07). */
  shipment?: { id: string; publicId: string } | null;
}

/**
 * Adds one document to a LOCKED order (or its shipment) in the caller's transaction: the order must be Accepted through
 * Completed; the caller's own upload of the purpose; a new version of the kind's current document on the same owner.
 * Returns the document id.
 */
export async function addDocumentLocked(t: TradeContext, order: LockedOrder, caller: OrderCaller, input: DocumentAddInput): Promise<string> {
  if (!documentsWritable(order)) throw new InvalidTransitionError("order", order.status, order.status, "upload_document");
  const userId = caller.party.userId!;
  const purpose = input.shipment ? "shipment_document" : "order_document";
  const [file] = await assertOrderUploads(t.tx, userId, purpose, [input.uploadId], "uploadId");
  const owner = input.shipment ? { ownerType: "shipment" as const, ownerId: input.shipment.id } : { ownerType: "order" as const, ownerId: order.id };
  const label = input.kind === "other" ? (input.label?.trim() || null) : null;
  const live = await t.tx.document.findMany({
    where: { ...owner, kind: input.kind, deletedAt: null, ...(input.kind === "other" ? { label } : {}) },
    select: { id: true, supersedesId: true, version: true, locked: true },
  });
  const current = currentDocumentIds(live);
  const previous = live.filter((d) => current.has(d.id)).sort((a, b) => b.version - a.version)[0] ?? null;
  const locksOn = t.flags.FF_ORDER_DOCUMENT_LOCKS === true;
  if (locksOn && previous?.locked) {
    throw conflict("document_locked", "This document is locked. Ask Tenzen Operations to unlock it before replacing it.", { documentId: previous.id });
  }
  const version = previous ? previous.version + 1 : 1;
  const doc = await t.tx.document
    .create({
      data: {
        ...owner,
        kind: input.kind,
        label,
        fileObjectId: file!.id,
        fileName: file!.originalName ?? `${input.kind}.pdf`,
        sizeBytes: file!.sizeBytes,
        visibility: "private",
        uploadedById: userId,
        version,
        supersedesId: previous?.id ?? null,
        locked: locksOn,
      },
      select: { id: true },
    })
    .catch((err: unknown) => {
      if ((err as { code?: unknown })?.code === "P2002") throw conflict("concurrent_update", "Someone else is changing this. Try again.");
      throw err;
    });
  await attachOrderUploads(t.tx, userId, purpose, [file!.id], doc.id);
  await audit(t.tx, {
    actor: caller.audit,
    action: input.shipment ? "shipment.document_added" : "order.document_added",
    entityType: input.shipment ? "Shipment" : "Order",
    entityId: input.shipment ? input.shipment.id : order.id,
    entityPublicId: input.shipment ? input.shipment.publicId : order.publicId,
    after: { documentId: doc.id, kind: input.kind, version, locked: locksOn },
    metadata: { orderId: order.publicId, ...(previous ? { supersedes: previous.id } : {}) },
    meta: caller.meta,
  });
  await writeOrderEvent(t, {
    orderId: order.id,
    shipmentId: input.shipment?.id ?? null,
    kind: "document_uploaded",
    party: caller.party,
    metadata: { documentId: doc.id, kind: input.kind, ...(input.shipment ? { shipmentId: input.shipment.publicId } : {}) },
  });
  return doc.id;
}

function supplierCaller(ctx: SessionContext, by: PermissionKey, supplierId: string, meta: RequestMeta): OrderCaller {
  return {
    by,
    audit: actorOf(ctx, "supplier"),
    party: { kind: "supplier", userId: ctx.user.id, companyId: supplierId },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
}

async function supplierWriteGate(t: TradeContext, ctx: SessionContext, order: LockedOrder): Promise<void> {
  const s = await t.tx.supplierCompany.findUnique({ where: { id: order.supplierId }, select: { status: true } });
  assertSupplierOrderWriteAllowed(ctx, { status: order.status, onHoldFromStatus: order.onHoldFromStatus, supplierStatus: s?.status ?? "suspended" }, t.flags);
}

async function documentResult(ctx: SessionContext, orderId: string, docId: string) {
  const client = db();
  const order = await client.order.findUniqueOrThrow({ where: { id: orderId }, select: { ...orderAccessSelect, shipments: { select: { id: true, publicId: true } } } });
  const docs = await client.document.findMany({ where: { id: docId }, select: docSelect });
  const all = await loadDocs(client, order.id, order.shipments);
  const current = currentDocumentIds(all);
  const flags = await getFlags();
  const [dto] = await documentDtos(client, order, docs, order.shipments, flags.FF_ORDER_DOCUMENT_LOCKS === true);
  return { ...dto!, current: current.has(docId) };
}

// ---- SORD-08 -------------------------------------------------------------------------------------------------------
export async function addSupplierOrderDocument(
  ctx: SessionContext,
  publicId: string,
  input: { uploadId: string; kind: OrderDocumentKind; label?: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const row = await db().order.findUnique({ where: { publicId }, select: orderAccessSelect });
  if (!row || !supplierCanReadOrder(ctx, row)) throw notFound("Order");
  const scope = { supplierCompanyId: row.supplierId };
  const by = keysForOrderDocumentKind(input.kind).find((k) => can(ctx.principal, k, scope));
  if (!by) {
    throw new ApiError("FORBIDDEN", "Your role can't upload this kind of document.", { reason: "missing_permission", fields: ["kind"] });
  }
  if (input.kind === "other" && !input.label?.trim()) throw validationFailed([{ path: "label", code: "required", message: "Name the document." }]);
  const caller = supplierCaller(ctx, by, row.supplierId, meta);
  const flags = await getFlags();
  const docId = await runTradeTransaction(
    async (t) => {
      const order = (await lockOrders(t, [row.id]))[0];
      if (!order || order.deletedAt || order.supplierId !== row.supplierId) throw notFound("Order");
      await supplierWriteGate(t, ctx, order);
      return addDocumentLocked(t, order, caller, input);
    },
    { flags },
  );
  return documentResult(ctx, row.id, docId);
}

// ---- SSHP-07 -------------------------------------------------------------------------------------------------------
export function shipmentParam(value: string | undefined): string {
  if (!value || !/^SHP-[0-9]{4,10}$/.test(value)) throw notFound("Shipment");
  return value;
}

export async function addShipmentDocument(
  ctx: SessionContext,
  shipmentPublicId: string,
  input: { uploadId: string; kind: OrderDocumentKind; label?: string },
  meta: RequestMeta,
) {
  assertOrderWriteAllowed(ctx);
  const shipment = await db().shipment.findUnique({ where: { publicId: shipmentPublicId }, select: { id: true, publicId: true, order: { select: orderAccessSelect } } });
  if (!shipment || !supplierCanReadOrder(ctx, shipment.order) || !can(ctx.principal, "supplier.shipments.view", { supplierCompanyId: shipment.order.supplierId })) {
    throw notFound("Shipment");
  }
  if (!can(ctx.principal, "supplier.shipments.write", { supplierCompanyId: shipment.order.supplierId })) throw forbidden("missing_permission");
  if (!SHIPMENT_DOCUMENT_KINDS.includes(input.kind)) {
    throw validationFailed([{ path: "kind", code: "invalid_kind", message: "Upload a proforma invoice or inspection report on the order instead." }]);
  }
  if (input.kind === "other" && !input.label?.trim()) throw validationFailed([{ path: "label", code: "required", message: "Name the document." }]);
  const caller = supplierCaller(ctx, "supplier.shipments.write", shipment.order.supplierId, meta);
  const flags = await getFlags();
  const docId = await runTradeTransaction(
    async (t) => {
      const order = (await lockOrders(t, [shipment.order.id]))[0];
      if (!order || order.deletedAt) throw notFound("Shipment");
      // B-86: shipments never move between orders while FF_SHIPMENT_REASSIGN is off; re-check under the order lock.
      const still = await t.tx.shipment.findFirst({ where: { id: shipment.id, orderId: order.id }, select: { id: true } });
      if (!still) throw conflict("concurrent_update", "Someone else is changing this. Try again.");
      await supplierWriteGate(t, ctx, order);
      return addDocumentLocked(t, order, caller, { ...input, shipment: { id: shipment.id, publicId: shipment.publicId } });
    },
    { flags },
  );
  return documentResult(ctx, shipment.order.id, docId);
}

// ---- ORD-11 --------------------------------------------------------------------------------------------------------
async function buyerOrderWithShipments(ctx: SessionContext, publicId: string) {
  const row = await db().order.findUnique({ where: { publicId }, select: { ...orderAccessSelect, shipments: { select: { id: true, publicId: true } } } });
  if (!row || !buyerCanReadOrder(ctx, row)) throw notFound("Order");
  return row;
}

export const archivePath = (orderPublicId: string) => `/api/v1/buyer/orders/${orderPublicId}/documents/archive`;

export async function listBuyerOrderDocuments(ctx: SessionContext, publicId: string) {
  const order = await buyerOrderWithShipments(ctx, publicId);
  const client = db();
  const flags = await getFlags();
  const docs = await loadDocs(client, order.id, order.shipments);
  const items = await documentDtos(client, order, docs, order.shipments, flags.FF_ORDER_DOCUMENT_LOCKS === true);
  return { items, documentCount: items.length, archiveUrl: items.length ? archivePath(order.publicId) : null };
}

// ---- ORD-12 zip ----------------------------------------------------------------------------------------------------
/** A file name safe inside a zip entry (no path separators or control characters). */
function entryName(s: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, "_").replace(/^\.+/, "_").trim();
  return clean.slice(0, 180) || "document";
}

/** A minimal zip writer (deflate, UTF-8 names, no zip64: documents are ≤ 20 MB each, BR-FILE-02). */
export function buildZip(entries: readonly { name: string; data: Uint8Array; at: Date }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const data = Buffer.from(e.data);
    const deflated = deflateRawSync(data);
    const crc = crc32(data) >>> 0;
    const d = e.at;
    const dosTime = ((d.getUTCHours() & 31) << 11) | ((d.getUTCMinutes() & 63) << 5) | (Math.floor(d.getUTCSeconds() / 2) & 31);
    const dosDate = (((d.getUTCFullYear() - 1980) & 127) << 9) | (((d.getUTCMonth() + 1) & 15) << 5) | (d.getUTCDate() & 31);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, deflated);
    centrals.push(central, name);
    offset += local.length + name.length + deflated.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/**
 * ORD-12: every document ORD-11 returns, read from storage on the server, as `<kind>-<n>-<fileName>` (n counts per
 * kind, oldest first). No documents → 409 `not_available`. A file missing in storage is 409 `not_available` too (never
 * a partial archive).
 */
export async function buyerOrderDocumentArchive(ctx: SessionContext, publicId: string): Promise<{ fileName: string; bytes: Buffer }> {
  const order = await buyerOrderWithShipments(ctx, publicId);
  const client = db();
  const docs = (await loadDocs(client, order.id, order.shipments)).reverse();
  if (!docs.length) throw conflict("not_available", "This order has no documents yet.");
  const files = await client.fileObject.findMany({
    where: { id: { in: docs.map((d) => d.fileObjectId).filter((x): x is string => !!x) }, deletedAt: null },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  const counters = new Map<string, number>();
  const entries: { name: string; data: Uint8Array; at: Date }[] = [];
  for (const d of docs) {
    const f = d.fileObjectId ? byId.get(d.fileObjectId) : undefined;
    const bytes = f ? await driverByName(f.driver).read(refOf(f)) : null;
    if (!bytes) throw conflict("not_available", "A document file is not available right now. Try again later.");
    const n = (counters.get(d.kind) ?? 0) + 1;
    counters.set(d.kind, n);
    entries.push({ name: `${d.kind}-${n}-${entryName(d.fileName ?? f!.originalName ?? "document")}`, data: bytes, at: d.createdAt });
  }
  return { fileName: `${order.publicId}-documents.zip`, bytes: buildZip(entries) };
}

// ---- AORD-09 (proposed, FF_ORDER_DOCUMENT_LOCKS; the route answers 404 while off) ---------------------------------
export async function unlockOrderDocuments(ctx: SessionContext, publicId: string, input: { reason: string }, meta: RequestMeta): Promise<string> {
  assertOrderWriteAllowed(ctx);
  if (!can(ctx.principal, "admin.orders.intervene")) throw forbidden("missing_permission");
  const row = await db().order.findUnique({ where: { publicId }, select: { id: true, deletedAt: true } });
  if (!row || row.deletedAt) throw notFound("Order");
  const caller: OrderCaller = {
    by: "admin.orders.intervene",
    audit: actorOf(ctx),
    party: { kind: "staff", userId: ctx.user.id, companyId: null },
    meta,
    impersonation: ctx.impersonation ?? undefined,
  };
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const order = (await lockOrders(t, [row.id]))[0];
      if (!order || order.deletedAt) throw notFound("Order");
      const shipments = await t.tx.shipment.findMany({ where: { orderId: order.id }, select: { id: true } });
      const where = { ...orderDocumentsWhere(order.id, shipments.map((s) => s.id)), locked: true };
      const locked = await t.tx.document.findMany({ where, select: { id: true } });
      if (!locked.length) throw new InvalidTransitionError("order", order.status, order.status, "unlock_documents");
      await t.tx.document.updateMany({
        where: { id: { in: locked.map((d) => d.id) } },
        data: { locked: false, unlockedAt: t.at, unlockedById: ctx.user.id, unlockReason: input.reason },
      });
      await audit(t.tx, {
        actor: caller.audit,
        action: "order.documents_unlocked",
        entityType: "Order",
        entityId: order.id,
        entityPublicId: order.publicId,
        before: { locked: locked.length },
        after: { locked: 0, unlocked: locked.map((d) => d.id) },
        metadata: { reason: input.reason },
        meta,
      });
      await writeOrderEvent(t, {
        orderId: order.id,
        kind: "documents_unlocked",
        party: caller.party,
        visibility: "staff",
        note: input.reason,
        metadata: { count: locked.length },
      });
    },
    { flags },
  );
  return row.id;
}
