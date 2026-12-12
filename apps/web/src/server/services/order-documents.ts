// T4-17: order and shipment documents (BR-ORD-21; `documents.owner_type` `order` / `shipment`), one service for every
// side: SORD-08 (supplier uploads on the order, kind → key rule), SSHP-07 (supplier uploads on the shipment), ORD-11
// (buyer list), ORD-12 (buyer zip), AORD-09 (Ops unlock) and SORD-13 / SORD-14 (supplier delete / replace of an
// unlocked document). Readers and the "current" rule come from order-access (`orderReadVia`, `orderDocumentsWhere`,
// `currentDocumentIds`); files are private and always served through UPL-05 (`order-access/files.ts`), never by a
// storage URL (BR-FILE-06).
//
// - Versions (flag on or off): a new upload of a kind supersedes the current document of that kind on the same owner
//   (`version` + 1, `supersedes_id`); the old version stays in history and the newest of each chain is `current`.
// - FF_ORDER_DOCUMENT_LOCKS off (B-85 off-behaviour): nothing is locked or deleted; SORD-13 / SORD-14 and AORD-09 404.
// - FF_ORDER_DOCUMENT_LOCKS on (BR-ORD-34, B-85 approved D-31): every upload is locked. A locked document can't be
//   deleted or replaced (409 `document_locked`); a newer version is always allowed. An Operations unlock (AORD-09,
//   reason, audit) lets the supplier delete (SORD-13: soft delete, the previous version is current again) or replace
//   (SORD-14: the replaced row is soft-deleted and leaves the history, the new row takes its place) the current
//   document once; the remaining / new document is locked again, and so is an unlocked document the next upload
//   supersedes.
// - Every upload writes audit `order.document_added` / `shipment.document_added` (BR-GEN-07) and a party-visible
//   `document_uploaded` timeline row; a delete / replace writes `*.document_deleted` / `*.document_replaced` (a
//   replacement also the `document_uploaded` row). No notification.
import { crc32 } from "node:zlib";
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
  buyerCanReadOrder,
  currentDocumentIds,
  orderAccessSelect,
  orderDocumentsWhere,
  supplierCanReadOrder,
} from "./order-access";
import {
  assertOrderNotHeld,
  assertSupplierOrderWrite,
  lockOrders,
  orderCaller,
  writeOrderEvent,
  type LockedOrder,
  type OrderCaller,
} from "./order-state";
import { assertOrderUploads, attachOrderUploads } from "./order-uploads";
import { orderDocumentDtos, orderDocumentSelect, partyOrderDocuments } from "./order-views";
import { runTradeTransaction, type TradeContext } from "./trade-state";
import { refOf } from "./uploads";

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

/** Accepted through Completed (and an order held from one of them): documents may be added. */
function documentsWritable(o: Pick<LockedOrder, "status" | "onHoldFromStatus">): boolean {
  return ORDER_STATUSES_FROM_ACCEPTED.includes(o.status) || (o.status === "on_hold" && !!o.onHoldFromStatus && ORDER_STATUSES_FROM_ACCEPTED.includes(o.onHoldFromStatus));
}

// ---- DTO (order-views `orderDocumentDtos`, shared with the shipment detail) -----------------------------------------
async function loadDocs(client: DbOrTx, orderId: string, shipments: readonly { id: string; publicId: string }[]) {
  return client.document.findMany({
    where: orderDocumentsWhere(orderId, shipments.map((s) => s.id)),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: orderDocumentSelect,
  });
}

const documentDtos = orderDocumentDtos;

// ---- Upload core (SORD-08, SSHP-07, SORD-06 PI) ----------------------------------------------------------------------
export interface DocumentAddInput {
  uploadId: string;
  kind: OrderDocumentKind;
  label?: string | null;
  /** Set for a shipment document (SSHP-07). */
  shipment?: { id: string; publicId: string } | null;
  /** The request field named in a 422 `invalid_upload` (default `uploadId`; SORD-06 `piUploadId`). */
  field?: string;
}

/**
 * Adds one document to a LOCKED order (or its shipment) in the caller's transaction: the order must be Accepted through
 * Completed; the caller's own upload of the purpose; a new version of the kind's current document on the same owner.
 * Returns the document id.
 */
export async function addDocumentLocked(t: TradeContext, order: LockedOrder, caller: OrderCaller, input: DocumentAddInput): Promise<string> {
  assertOrderNotHeld(t, order, caller, "upload_document");
  if (!documentsWritable(order)) throw new InvalidTransitionError("order", order.status, order.status, "upload_document");
  const userId = caller.party.userId!;
  const purpose = input.shipment ? "shipment_document" : "order_document";
  const [file] = await assertOrderUploads(t.tx, userId, purpose, [input.uploadId], input.field ?? "uploadId");
  const owner = input.shipment ? { ownerType: "shipment" as const, ownerId: input.shipment.id } : { ownerType: "order" as const, ownerId: order.id };
  const label = input.kind === "other" ? (input.label?.trim() || null) : null;
  const live = await t.tx.document.findMany({
    where: { ...owner, kind: input.kind, deletedAt: null, ...(input.kind === "other" ? { label } : {}) },
    select: { id: true, supersedesId: true, version: true, locked: true },
  });
  const current = currentDocumentIds(live);
  const previous = live.filter((d) => current.has(d.id)).sort((a, b) => b.version - a.version)[0] ?? null;
  const locksOn = t.flags.FF_ORDER_DOCUMENT_LOCKS === true;
  // BR-ORD-34: a newer version is always allowed; an unlocked previous version locks again on the next upload.
  if (locksOn && previous && !previous.locked) await t.tx.document.update({ where: { id: previous.id }, data: { locked: true } });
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

const supplierCaller = (ctx: SessionContext, by: PermissionKey, supplierId: string, meta: RequestMeta): OrderCaller =>
  orderCaller(ctx, "supplier", by, supplierId, meta);

async function documentResult(ctx: SessionContext, orderId: string, docId: string) {
  const client = db();
  const order = await client.order.findUniqueOrThrow({ where: { id: orderId }, select: { ...orderAccessSelect, shipments: { select: { id: true, publicId: true } } } });
  const docs = await client.document.findMany({ where: { id: docId }, select: orderDocumentSelect });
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
      await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "upload_document", hold: false }); // hold: addDocumentLocked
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
      await assertSupplierOrderWrite(t, caller, order, { attemptedAction: "upload_document", hold: false }); // hold: addDocumentLocked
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
  const items = await partyOrderDocuments(client, order, order.shipments, flags.FF_ORDER_DOCUMENT_LOCKS === true);
  return { items, documentCount: items.length, archiveUrl: items.length ? archivePath(order.publicId) : null };
}

// ---- ORD-12 zip ----------------------------------------------------------------------------------------------------
/** A file name safe inside a zip entry (no path separators or control characters). */
function entryName(s: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, "_").replace(/^\.+/, "_").trim();
  return clean.slice(0, 180) || "document";
}

/** ORD-12 caps (security M4 M-1): at most 50 files and 200 MB in one archive. */
export const ARCHIVE_MAX_FILES = 50;
export const ARCHIVE_MAX_BYTES = 200 * 1024 * 1024;

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  at: Date;
}

/**
 * A minimal streaming zip writer (security M4 M-1): entries are STORED (PDF / JPG / XLSX are already compressed, and
 * no synchronous deflate blocks the event loop), UTF-8 names, no zip64 (the caps keep every size and offset far below
 * 4 GiB and 65,535 entries). Each entry is pulled from `entries` only when the consumer asks for more bytes, so at most
 * one file is held in memory at a time. Yields the local header + data per entry, then the central directory.
 */
export async function* zipChunks(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): AsyncGenerator<Buffer> {
  const centrals: Buffer[] = [];
  let offset = 0;
  let count = 0;
  for await (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const data = Buffer.from(e.data);
    const crc = crc32(data) >>> 0;
    const d = e.at;
    const dosTime = ((d.getUTCHours() & 31) << 11) | ((d.getUTCMinutes() & 63) << 5) | (Math.floor(d.getUTCSeconds() / 2) & 31);
    const dosDate = (((d.getUTCFullYear() - 1980) & 127) << 9) | (((d.getUTCMonth() + 1) & 15) << 5) | (d.getUTCDate() & 31);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10); // stored
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
    count += 1;
    yield Buffer.concat([local, name]);
    yield data;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([cd, end]);
}

/** The whole archive in one Buffer (unit tests and small callers). */
export async function buildZip(entries: readonly ZipEntry[]): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of zipChunks(entries)) parts.push(c);
  return Buffer.concat(parts);
}

/**
 * ORD-12: the CURRENT version of every document ORD-11 returns (security M4 M-1; superseded versions stay downloadable
 * one by one through UPL-05), read from storage on the server, as `<kind>-<n>-<fileName>` (n counts per kind, oldest
 * first). No documents → 409 `not_available`; more than ARCHIVE_MAX_FILES files or ARCHIVE_MAX_BYTES bytes → 422
 * `not_available` (download them one by one). One `order.documents_downloaded` audit row per archive lists the
 * document and file ids (security M4 M-2; `via` and, during "view as", the staff member through `actorOf`).
 * The archive is streamed one file at a time. The first file is read before the response starts, so a storage outage
 * is 409 `not_available`; a file that disappears mid-transfer aborts the download (the client never gets an archive
 * with a missing entry).
 */
export async function buyerOrderDocumentArchive(
  ctx: SessionContext,
  publicId: string,
  meta: RequestMeta,
): Promise<{ fileName: string; stream: ReadableStream<Uint8Array> }> {
  const order = await buyerOrderWithShipments(ctx, publicId);
  const client = db();
  const all = await loadDocs(client, order.id, order.shipments);
  const current = currentDocumentIds(all);
  const docs = all.filter((d) => current.has(d.id)).reverse();
  if (!docs.length) throw conflict("not_available", "This order has no documents yet.");
  const files = await client.fileObject.findMany({
    where: { id: { in: docs.map((d) => d.fileObjectId).filter((x): x is string => !!x) }, deletedAt: null },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  const totalBytes = docs.reduce((n, d) => n + Number((d.fileObjectId ? byId.get(d.fileObjectId)?.sizeBytes : null) ?? d.sizeBytes ?? 0), 0);
  if (docs.length > ARCHIVE_MAX_FILES || totalBytes > ARCHIVE_MAX_BYTES) {
    throw new ApiError("VALIDATION_FAILED", "This order has too many documents to download as one file. Download them one by one.", {
      reason: "not_available",
      issues: [],
      fileCount: docs.length,
      totalBytes,
      maxFiles: ARCHIVE_MAX_FILES,
      maxBytes: ARCHIVE_MAX_BYTES,
    });
  }
  const counters = new Map<string, number>();
  const plan = docs.map((d) => {
    const f = d.fileObjectId ? byId.get(d.fileObjectId) : undefined;
    const n = (counters.get(d.kind) ?? 0) + 1;
    counters.set(d.kind, n);
    return { doc: d, file: f, name: `${d.kind}-${n}-${entryName(d.fileName ?? f?.originalName ?? "document")}` };
  });
  if (plan.some((p) => !p.file)) throw conflict("not_available", "A document file is not available right now. Try again later.");
  const read = async (p: (typeof plan)[number]): Promise<ZipEntry> => {
    const bytes = await driverByName(p.file!.driver).read(refOf(p.file!));
    if (!bytes) throw conflict("not_available", "A document file is not available right now. Try again later.");
    return { name: p.name, data: bytes, at: p.doc.createdAt };
  };
  const first = await read(plan[0]!);
  await audit(client, {
    actor: actorOf(ctx, "buyer"),
    action: "order.documents_downloaded",
    entityType: "Order",
    entityId: order.id,
    entityPublicId: order.publicId,
    metadata: {
      via: "buyer",
      documentIds: plan.map((p) => p.doc.id),
      fileIds: plan.map((p) => p.file!.id),
      count: plan.length,
      totalBytes,
    },
    meta,
  });
  async function* entries(): AsyncGenerator<ZipEntry> {
    yield first;
    for (const p of plan.slice(1)) yield read(p);
  }
  const chunks = zipChunks(entries());
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value));
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
  return { fileName: `${order.publicId}-documents.zip`, stream };
}

// ---- AORD-09 (BR-ORD-34 approved D-31, FF_ORDER_DOCUMENT_LOCKS; the route answers 404 while off) ------------------
export async function unlockOrderDocuments(
  ctx: SessionContext,
  publicId: string,
  input: { documentId: string; reason: string },
  meta: RequestMeta,
): Promise<string> {
  assertOrderWriteAllowed(ctx);
  if (!can(ctx.principal, "admin.orders.intervene")) throw forbidden("missing_permission");
  const row = await db().order.findUnique({ where: { publicId }, select: { id: true, deletedAt: true } });
  if (!row || row.deletedAt) throw notFound("Order");
  const caller = orderCaller(ctx, "staff", "admin.orders.intervene", null, meta);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const order = (await lockOrders(t, [row.id]))[0];
      if (!order || order.deletedAt) throw notFound("Order");
      const shipments = await t.tx.shipment.findMany({ where: { orderId: order.id }, select: { id: true } });
      // B-85 (approved D-31): Operations unlock ONE document, the current live version of its kind; the supplier may
      // then delete or replace it once (SORD-13 / SORD-14). Another order's document, or a deleted one, is 404.
      const docWhere = orderDocumentsWhere(order.id, shipments.map((s) => s.id));
      const doc = await t.tx.document.findFirst({
        where: { ...docWhere, id: input.documentId },
        select: { id: true, locked: true, supersededBy: { select: { id: true, deletedAt: true } } },
      });
      if (!doc) throw notFound("Document");
      if (doc.supersededBy && doc.supersededBy.deletedAt === null) throw conflict("not_current", "Only the current version of a document can be unlocked.", { documentId: doc.id });
      if (!doc.locked) throw new InvalidTransitionError("order", order.status, order.status, "unlock_documents");
      const locked = [{ id: doc.id }];
      await t.tx.document.update({
        where: { id: doc.id },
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
        metadata: { reason: input.reason, documentId: doc.id },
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

// ---- SORD-13 delete / SORD-14 replace (BR-ORD-34, FF_ORDER_DOCUMENT_LOCKS; the routes answer 404 while off) -------
type ManageAction = "delete_document" | "replace_document";

const manageSelect = {
  id: true,
  ownerType: true,
  ownerId: true,
  kind: true,
  label: true,
  version: true,
  supersedesId: true,
  locked: true,
} as const;

/**
 * The supplier's view of one live document of the order or its shipments: 404 for another company's order, a document
 * of another order or a deleted one; 403 `missing_permission` without the key an upload of that document needs (SORD-08
 * kind → key rule on the order, `supplier.shipments.write` on a shipment).
 */
async function supplierDocumentTarget(ctx: SessionContext, publicId: string, documentId: string, meta: RequestMeta) {
  assertOrderWriteAllowed(ctx);
  const client = db();
  const row = await client.order.findUnique({ where: { publicId }, select: { ...orderAccessSelect, shipments: { select: { id: true } } } });
  if (!row || !supplierCanReadOrder(ctx, row)) throw notFound("Order");
  const doc = await client.document.findFirst({
    where: { AND: [{ id: documentId }, orderDocumentsWhere(row.id, row.shipments.map((s) => s.id))] },
    select: { ownerType: true, kind: true },
  });
  if (!doc) throw notFound("Document");
  const keys: PermissionKey[] = doc.ownerType === "shipment" ? ["supplier.shipments.write"] : keysForOrderDocumentKind(doc.kind as OrderDocumentKind);
  const by = keys.find((k) => can(ctx.principal, k, { supplierCompanyId: row.supplierId }));
  if (!by) throw new ApiError("FORBIDDEN", "Your role can't change this kind of document.", { reason: "missing_permission" });
  return { row, caller: supplierCaller(ctx, by, row.supplierId, meta) };
}

/** Under the order lock: the gates of an upload, then the document must be unlocked and the current version of its chain. */
async function lockedManageTarget(
  t: TradeContext,
  row: { id: string; supplierId: string },
  caller: OrderCaller,
  documentId: string,
  action: ManageAction,
) {
  const order = (await lockOrders(t, [row.id]))[0];
  if (!order || order.deletedAt || order.supplierId !== row.supplierId) throw notFound("Order");
  await assertSupplierOrderWrite(t, caller, order, { attemptedAction: action, hold: false });
  assertOrderNotHeld(t, order, caller, action);
  if (t.flags.FF_ORDER_DOCUMENT_LOCKS !== true) throw notFound("Document");
  if (!documentsWritable(order)) throw new InvalidTransitionError("order", order.status, order.status, action);
  const shipments = await t.tx.shipment.findMany({ where: { orderId: order.id }, select: { id: true, publicId: true } });
  const doc = await t.tx.document.findFirst({
    where: { AND: [{ id: documentId }, orderDocumentsWhere(order.id, shipments.map((s) => s.id))] },
    select: manageSelect,
  });
  if (!doc) throw notFound("Document");
  if (doc.locked) {
    throw conflict("document_locked", "This document is locked. Ask Tenzen Operations to unlock it, or upload a newer version.", { documentId: doc.id });
  }
  const newer = await t.tx.document.findFirst({ where: { supersedesId: doc.id, deletedAt: null }, select: { id: true } });
  if (newer) throw conflict("not_current", "Only the latest version of a document can be deleted or replaced.", { documentId: doc.id });
  const shipment = doc.ownerType === "shipment" ? (shipments.find((s) => s.id === doc.ownerId) ?? null) : null;
  return { order, doc, shipment };
}

/**
 * SORD-13: soft-deletes an unlocked current document (`deleted_at`): it leaves ORD-11 / SORD-02 and its chain, so the
 * previous version, if any, is current again (and locked). Audit `order.document_deleted` / `shipment.document_deleted`.
 */
export async function deleteSupplierOrderDocument(ctx: SessionContext, publicId: string, documentId: string, meta: RequestMeta): Promise<void> {
  const { row, caller } = await supplierDocumentTarget(ctx, publicId, documentId, meta);
  const flags = await getFlags();
  await runTradeTransaction(
    async (t) => {
      const { order, doc, shipment } = await lockedManageTarget(t, row, caller, documentId, "delete_document");
      // `supersedes_id` is unique: the deleted row lets go of its predecessor so the next upload can supersede it.
      await t.tx.document.update({ where: { id: doc.id }, data: { deletedAt: t.at, supersedesId: null } });
      if (doc.supersedesId) await t.tx.document.update({ where: { id: doc.supersedesId }, data: { locked: true } });
      await audit(t.tx, {
        actor: caller.audit,
        action: shipment ? "shipment.document_deleted" : "order.document_deleted",
        entityType: shipment ? "Shipment" : "Order",
        entityId: shipment ? shipment.id : order.id,
        entityPublicId: shipment ? shipment.publicId : order.publicId,
        before: { documentId: doc.id, kind: doc.kind, version: doc.version, locked: false },
        after: { documentId: doc.id, deleted: true, current: doc.supersedesId },
        metadata: { orderId: order.publicId },
        meta: caller.meta,
      });
    },
    { flags },
  );
}

/**
 * SORD-14: replaces an unlocked current document with the caller's own new upload (`order_document`, or
 * `shipment_document` for a shipment's document): the replaced row is soft-deleted and is not kept as a version; the new
 * row takes its version and predecessor and is locked. Audit `order.document_replaced` / `shipment.document_replaced`
 * and a party-visible `document_uploaded` timeline row.
 */
export async function replaceSupplierOrderDocument(
  ctx: SessionContext,
  publicId: string,
  documentId: string,
  input: { uploadId: string },
  meta: RequestMeta,
) {
  const { row, caller } = await supplierDocumentTarget(ctx, publicId, documentId, meta);
  const flags = await getFlags();
  const docId = await runTradeTransaction(
    async (t) => {
      const { order, doc, shipment } = await lockedManageTarget(t, row, caller, documentId, "replace_document");
      const userId = caller.party.userId!;
      const purpose = shipment ? "shipment_document" : "order_document";
      const [file] = await assertOrderUploads(t.tx, userId, purpose, [input.uploadId], "uploadId");
      await t.tx.document.update({ where: { id: doc.id }, data: { deletedAt: t.at, supersedesId: null } });
      // Like any upload, the replacement locks an unlocked predecessor it supersedes.
      if (doc.supersedesId) await t.tx.document.update({ where: { id: doc.supersedesId }, data: { locked: true } });
      const created = await t.tx.document
        .create({
          data: {
            ownerType: doc.ownerType,
            ownerId: doc.ownerId,
            kind: doc.kind,
            label: doc.label,
            fileObjectId: file!.id,
            fileName: file!.originalName ?? `${doc.kind}.pdf`,
            sizeBytes: file!.sizeBytes,
            visibility: "private",
            uploadedById: userId,
            version: doc.version,
            supersedesId: doc.supersedesId,
            locked: true,
          },
          select: { id: true },
        })
        .catch((err: unknown) => {
          if ((err as { code?: unknown })?.code === "P2002") throw conflict("concurrent_update", "Someone else is changing this. Try again.");
          throw err;
        });
      await attachOrderUploads(t.tx, userId, purpose, [file!.id], created.id);
      await audit(t.tx, {
        actor: caller.audit,
        action: shipment ? "shipment.document_replaced" : "order.document_replaced",
        entityType: shipment ? "Shipment" : "Order",
        entityId: shipment ? shipment.id : order.id,
        entityPublicId: shipment ? shipment.publicId : order.publicId,
        before: { documentId: doc.id, kind: doc.kind, version: doc.version, locked: false },
        after: { documentId: created.id, kind: doc.kind, version: doc.version, locked: true },
        metadata: { orderId: order.publicId, replaces: doc.id },
        meta: caller.meta,
      });
      await writeOrderEvent(t, {
        orderId: order.id,
        shipmentId: shipment?.id ?? null,
        kind: "document_uploaded",
        party: caller.party,
        metadata: { documentId: created.id, kind: doc.kind, ...(shipment ? { shipmentId: shipment.publicId } : {}) },
      });
      return created.id;
    },
    { flags },
  );
  return documentResult(ctx, row.id, docId);
}
