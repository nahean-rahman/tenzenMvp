// M4 fulfilment seed (T4-05; scope §6 "Seed", ADR-010, CTO D1/D2/D4/D8; data in seed/data/fulfilment.ts). FICTIONAL.
// - Carriers: the spec 11 reference list (CARR-01) with https tracking-link templates; seeded shipments are linked.
// - Orders ORD-24040..24054 in every status and side state not already covered by spec 11 (Draft, Accepted, Ready for
//   Shipment, Shipped, Cancelled x2, Rejected, On Hold) plus the special cases of the T4-05 row; a suspended supplier
//   SUP-1022 whose accepted order continues; dispute DSP-0108 on an order delivered 8 days ago.
// - A timeline (`order_events`, D8) and audit rows for every order (spec 11, M3 and M4), built by one function that
//   follows the corrected machines: the order steps through every lifecycle status a shipment event implies
//   (BR-ORD-13), shipments start in `ready` (D4), the payment record is created `awaiting` on accept and moves to
//   `pending_clearance` on confirmation (D1). Transitions the M0 seed already audited (`audit:ord*`) and the M3
//   `order.created` row of ORD-24019 are not audited twice.
// - Repairs (guarded, idempotent) converge rows of earlier seeds: M4 columns of spec 11 orders and shipments, carrier
//   links, the dropped SHP-7731 `preparing` event, carrier-fed event sources (no carrier feed in V1, D-02) and the
//   payment row of the still-pending ORD-24002 (no record before acceptance, D1).
// Idempotent: deterministic ids, ON CONFLICT DO NOTHING, updates only while a row still holds the old seed value.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Prisma } from "../src/generated/client";
import {
  M4_DOCUMENTS,
  M4_ORDER_MESSAGES,
  M4_ORDERS,
  M4_SUSPENDED_SUPPLIER,
  SEED_CARRIERS,
  type M4OrderDef,
  type ShipEv,
  type ShipStatus,
  type Who,
} from "./data/fulfilment";
import { M5_ORDERS } from "./data/money-support";
import { putSeedFile, seedStorageDriver } from "./files";
import { addDays, categoryIdsFor, d, employeeRangeFor, insertMany, log, raiseCounterAbove, uid, type Db } from "./helpers";
import { userId } from "./identity";
import { buyerUser, liveEvents, ORDERS as SPEC11_ORDERS, SEED_SHIPS, seedEventAuthor, supplierUser } from "./trade";

type OrderStatus = M4OrderDef["status"];
type EventKind = Prisma.OrderEventCreateManyInput["kind"];

const u = (email: string) => userId(`${email}@example.test`);
const rafiq = u("rafiq.islam");
const nusrat = u("nusrat.jahan");
const shafiq = u("shafiq.ullah"); // SUP-1001 logistics
const SUP1022_OWNER = userId(M4_SUSPENDED_SUPPLIER.owner.email);
const supUser = (s: string) => (s === M4_SUSPENDED_SUPPLIER.id ? SUP1022_OWNER : supplierUser(s));

const LIFECYCLE: OrderStatus[] = [
  "draft",
  "pending_supplier_acceptance",
  "accepted",
  "processing",
  "ready_for_shipment",
  "shipped",
  "in_transit",
  "delivered",
  "payment_cleared",
  "completed",
];
/** BR-ORD-13 (scope §5 S2): the order status a shipment status implies; `booked` changes nothing. */
const ORDER_FOR_SHIPMENT: Record<ShipStatus, OrderStatus | null> = {
  ready: "ready_for_shipment",
  booked: null,
  picked_up: "shipped",
  at_origin_port: "shipped",
  departed: "shipped",
  in_transit: "in_transit",
  arrived: "in_transit",
  customs_cleared: "in_transit",
  out_for_delivery: "in_transit",
  delivered: "delivered",
};
/** ADR-010 item 2 / audit.ts TRANSITION_AUDIT_EVENTS.order. */
const ORDER_ACTION: Record<OrderStatus, string> = {
  draft: "order.created",
  pending_supplier_acceptance: "order.submitted",
  accepted: "order.accepted",
  rejected: "order.rejected",
  cancelled: "order.cancelled",
  processing: "order.processing_started",
  ready_for_shipment: "order.ready_for_shipment",
  shipped: "order.shipped",
  in_transit: "order.in_transit",
  delivered: "order.delivered",
  payment_cleared: "order.payment_cleared",
  completed: "order.completed",
  on_hold: "order.on_hold",
};

// ---- normalised history (spec 11 orders, ORD-24019 and the M4 orders) ------------------------------------------------

interface Hist {
  id: string;
  buyer: string;
  supplier: string;
  status: OrderStatus;
  draftAt?: string;
  submittedAt: string | null;
  extend?: M4OrderDef["extend"];
  acceptedAt?: string;
  processingAt?: string;
  readyAt?: string;
  shipment?: {
    id: string;
    events: [ShipStatus, string, "supplier" | "admin" | "system", string | null][]; // status, at, source, author
    trackingAt?: string;
    delay?: { at: string; reason: string; newEta: string };
    buyerReminderAt?: string;
  };
  /** Order moves not implied by a shipment event (ORD-24018: Operations moved it In Transit at departure, M0 audit). */
  explicit?: { to: OrderStatus; at: string; who: Who }[];
  confirm?: { at: string; auto: boolean };
  cleared?: { at: string; who: Who };
  completed?: { at: string; who: Who };
  cancel?: M4OrderDef["cancel"];
  reject?: M4OrderDef["reject"];
  hold?: M4OrderDef["hold"];
  progressNote?: { at: string; note: string };
  /** Target statuses whose audit row an earlier seed already wrote (`created` = the creation row). */
  audited?: (OrderStatus | "created")[];
  /** Payment record history (D1) for orders seeded by this file; spec 11 payment history belongs to M5. */
  payments: boolean;
}

const at10 = (date: string, time = "09:00:00") => (date.length === 10 ? `${date}T${time}Z` : date);

/** Spec 11 / M0 orders (trade.ts) as histories. Times not stored on the row are chosen consistent with it. */
const SPEC11: Record<string, Omit<Hist, "id" | "buyer" | "supplier" | "status" | "submittedAt" | "acceptedAt" | "shipment" | "payments">> = {
  "ORD-24018": {
    processingAt: "2026-10-09T08:00:00Z",
    readyAt: "2026-11-08T07:00:00Z",
    explicit: [{ to: "in_transit", at: "2026-11-18T10:00:00Z", who: "ops" }],
    audited: ["in_transit"],
    progressNote: undefined,
  },
  "ORD-24011": {
    processingAt: "2026-11-05T08:30:00Z",
    audited: ["processing"],
    progressNote: { at: "2026-11-27T06:00:00Z", note: "Cutting is 60% complete. Sewing starts on 2 Dec." },
  },
  "ORD-23987": { processingAt: "2026-09-18T08:00:00Z", readyAt: "2026-10-15T07:00:00Z", audited: ["delivered"] },
  "ORD-23950": {
    processingAt: "2026-08-23T08:00:00Z",
    readyAt: "2026-09-12T07:00:00Z",
    confirm: { at: "2026-10-26T12:00:00Z", auto: false },
    cleared: { at: "2026-11-02T08:00:00Z", who: "finance" },
    audited: ["payment_cleared"],
  },
  "ORD-23902": {
    processingAt: "2026-07-13T08:00:00Z",
    readyAt: "2026-08-28T07:00:00Z",
    confirm: { at: "2026-10-01T09:00:00Z", auto: false },
    cleared: { at: "2026-10-06T08:00:00Z", who: "finance" },
    completed: { at: "2026-11-20T10:00:00Z", who: "finance" }, // M0 audit row: Finance completed it
    audited: ["completed"],
  },
  "ORD-23871": { processingAt: "2026-09-28T08:00:00Z", readyAt: "2026-10-08T07:00:00Z" },
  "ORD-24002": { audited: ["created"] },
};

function spec11Histories(): Hist[] {
  const out: Hist[] = SPEC11_ORDERS.map((o) => {
    const ship = SEED_SHIPS.find((s) => s.order === o.id);
    return {
      id: o.id,
      buyer: o.buyer,
      supplier: o.supplier,
      status: o.status as OrderStatus,
      submittedAt: at10(o.submitted),
      acceptedAt: o.accepted ? at10(o.accepted, "10:00:00") : undefined,
      shipment: ship
        ? {
            id: ship.id,
            events: liveEvents(ship).map((e) => [e[0] as ShipStatus, e[2], e[3] === "admin" ? "admin" : "supplier", seedEventAuthor(ship, e)]),
            trackingAt: ship.tracking ? liveEvents(ship)[0]![2] : undefined,
          }
        : undefined,
      payments: false,
      ...SPEC11[o.id],
    };
  });
  // ORD-24019: created on accepting QT-1050 (M3 seed, audited there as `order.created`).
  out.push({ id: "ORD-24019", buyer: "BUY-2006", supplier: "SUP-1006", status: "pending_supplier_acceptance", submittedAt: "2026-11-27T10:00:00Z", audited: ["created"], payments: false });
  return out;
}

function m4History(o: M4OrderDef): Hist {
  const s = o.shipment;
  const author = (src: ShipEv[3]) => (src === "admin" ? rafiq : src === "system" ? null : supUser(o.supplier));
  return {
    id: o.id,
    buyer: o.buyer,
    supplier: o.supplier,
    status: o.status,
    draftAt: o.draftAt,
    submittedAt: o.submittedAt ?? null,
    extend: o.extend,
    acceptedAt: o.acceptedAt,
    processingAt: o.processingAt,
    readyAt: o.readyAt,
    shipment: s
      ? { id: s.id, events: s.events.map((e) => [e[0], e[1], e[3], author(e[3])]), trackingAt: s.trackingAt, delay: s.delay, buyerReminderAt: s.buyerReminderAt }
      : undefined,
    confirm: o.confirm ? { at: o.confirm.at, auto: o.confirm.auto } : undefined,
    // M5 (CTO D4): Finance clears, the order completes at once (system) while FF_COMPLETE_ON_SETTLEMENT is off.
    cleared: o.cleared ? { at: o.cleared.at, who: "finance" } : undefined,
    completed: o.completed ? { at: o.completed.at, who: "system" } : undefined,
    cancel: o.cancel,
    reject: o.reject,
    hold: o.hold,
    progressNote: o.progressNote,
    payments: !o.m5Payment, // M5 orders: payment row and history by money-support.ts
  };
}

// ---- timeline builder -------------------------------------------------------------------------------------------

interface Entry {
  key: string;
  at: Date;
  kind: EventKind;
  from?: OrderStatus | null;
  to?: OrderStatus;
  who: Who;
  shipment?: string;
  visibility: "parties" | "staff";
  note?: string | null;
  meta?: Record<string, unknown>;
  audit?: { action: string; type: "Order" | "Shipment" | "Payment"; entity: string; before?: unknown; after: unknown; meta?: Record<string, unknown> } | null;
}

interface Built {
  entries: Entry[];
  firstAt: Partial<Record<OrderStatus, Date>>;
  final: OrderStatus;
  deliveredAt?: Date;
  shipmentStatus?: ShipStatus;
  payment?: "awaiting" | "pending_clearance";
}

/** Builds the timeline of one order. Happenings at the same instant keep their listed order (+1 ms each). */
function build(h: Hist): Built {
  type H = { at: string; run: (t: Date) => void };
  const hs: H[] = [];
  const entries: Entry[] = [];
  const firstAt: Built["firstAt"] = {};
  let cur: OrderStatus | null = null;
  let shp: ShipStatus | undefined;
  let deliveredAt: Date | undefined;
  let payment: Built["payment"];
  let seq = 0;
  const audited = new Set(h.audited ?? []);

  const status = (to: OrderStatus, t: Date, who: Who, extra: { note?: string | null; meta?: Record<string, unknown>; shipment?: string; created?: boolean; after?: Record<string, unknown> } = {}) => {
    const from = cur;
    const key = extra.created ? "created" : to;
    const skipAudit = audited.has(key as OrderStatus | "created");
    entries.push({
      key: `${h.id}:status:${to}`,
      at: t,
      kind: "status_changed",
      from,
      to,
      who,
      shipment: extra.shipment,
      visibility: "parties",
      note: extra.note ?? null,
      meta: extra.meta,
      audit: skipAudit
        ? null
        : {
            action: extra.created ? "order.created" : ORDER_ACTION[to],
            type: "Order",
            entity: h.id,
            before: from ? { status: from } : undefined,
            after: { status: to, ...(extra.after ?? {}) },
            meta: extra.meta,
          },
    });
    cur = to;
    firstAt[to] ??= t;
    if (to === "delivered") deliveredAt ??= t;
  };
  const other = (e: Omit<Entry, "at"> & { at: Date }) => entries.push(e);
  const add = (at: string, run: (t: Date) => void) => hs.push({ at, run });

  // creation and placement
  if (h.draftAt) {
    add(h.draftAt, (t) => status("draft", t, "buyer", { created: true }));
    if (h.submittedAt) add(h.submittedAt, (t) => status("pending_supplier_acceptance", t, "buyer"));
  } else if (h.submittedAt) {
    add(h.submittedAt, (t) => status("pending_supplier_acceptance", t, "buyer", { created: true }));
  }
  if (h.extend) {
    const ext = h.extend;
    add(ext.at, (t) =>
      other({
        key: `${h.id}:deadline_extended`,
        at: t,
        kind: "deadline_extended",
        who: "ops",
        visibility: "parties",
        note: ext.reason,
        meta: { deadline: d(ext.to).toISOString() },
        audit: { action: "order.deadline_extended", type: "Order", entity: h.id, before: { acceptanceDeadline: addDays(d(h.submittedAt!), 5).toISOString() }, after: { acceptanceDeadline: d(ext.to).toISOString(), reason: ext.reason } },
      }),
    );
  }
  if (h.reject) {
    const r = h.reject;
    add(r.at, (t) => status("rejected", t, "supplier", { note: r.reason, after: { reason: r.reason } }));
  }
  if (h.acceptedAt) {
    add(h.acceptedAt, (t) => {
      status("accepted", t, "supplier");
      if (!h.payments) return;
      payment = "awaiting";
      other({
        key: `${h.id}:payment:awaiting`,
        at: t,
        kind: "payment_status",
        who: "system",
        visibility: "parties",
        meta: { paymentStatus: "awaiting" },
        audit: { action: "payment.created", type: "Payment", entity: `pay:${h.id}`, after: { status: "awaiting", createdReason: "order_accepted" }, meta: { triggeredBy: supUser(h.supplier), orderPublicId: h.id } },
      });
    });
  }
  if (h.processingAt) add(h.processingAt, (t) => status("processing", t, "supplier"));
  if (h.progressNote) {
    const p = h.progressNote;
    add(p.at, (t) =>
      other({ key: `${h.id}:progress_note`, at: t, kind: "progress_note", who: "supplier", visibility: "parties", note: p.note, audit: { action: "order.progress_note_added", type: "Order", entity: h.id, after: { note: p.note } } }),
    );
  }
  if (h.readyAt) add(h.readyAt, (t) => status("ready_for_shipment", t, h.supplier === "SUP-1001" ? "logistics" : "supplier"));
  if (h.shipment) {
    const s = h.shipment;
    s.events.forEach(([st, at, src, author], i) => {
      add(at, (t) => {
        const who: Who = src === "admin" ? "ops" : src === "system" ? "system" : author === shafiq ? "logistics" : "supplier";
        const prev = shp;
        shp = st;
        const meta = { shipmentId: s.id, shipmentStatus: st, shipmentEventId: uid(`evt:${s.id}:${i}`) };
        if (i === 0) {
          other({ key: `${h.id}:shipment_created`, at: t, kind: "shipment_created", who, shipment: s.id, visibility: "parties", meta, audit: { action: "shipment.created", type: "Shipment", entity: s.id, after: { status: st, orderPublicId: h.id } } });
        } else {
          other({
            key: `${h.id}:shipment:${st}`,
            at: t,
            kind: "shipment_status",
            who: src === "system" ? "system" : who,
            shipment: s.id,
            visibility: "parties",
            meta,
            audit: { action: `shipment.${st}`, type: "Shipment", entity: s.id, before: { status: prev }, after: { status: st }, meta: src === "system" ? { triggeredBy: buyerUser(h.buyer) } : undefined },
          });
        }
        // The order follows (BR-ORD-13), one step per lifecycle status in between.
        const target = ORDER_FOR_SHIPMENT[st];
        if (!target || !cur) return;
        const ci = LIFECYCLE.indexOf(cur);
        const ti = LIFECYCLE.indexOf(target);
        if (ci < 0 || ti <= ci) return; // side state, behind or equal: unchanged
        for (let k = ci + 1; k <= ti; k++) {
          const to = LIFECYCLE[k]!;
          // A buyer confirmation from In Transit delivers the order as the buyer (confirm_delivery, ORD-08).
          const stepWho: Who = src === "system" && to === "delivered" ? "buyer" : who;
          status(to, new Date(t.getTime() + (k - ci - 1)), stepWho, { shipment: s.id, meta: { shipmentId: s.id, shipmentEventId: uid(`evt:${s.id}:${i}`) } });
        }
      });
    });
    if (s.trackingAt) {
      const ta = s.trackingAt;
      add(ta, (t) =>
        other({ key: `${h.id}:tracking_added`, at: t, kind: "tracking_added", who: h.supplier === "SUP-1001" ? "logistics" : "supplier", shipment: s.id, visibility: "parties", meta: { shipmentId: s.id }, audit: { action: "shipment.tracking_added", type: "Shipment", entity: s.id, after: { trackingAdded: true } } }),
      );
    }
    if (s.delay) {
      const dl = s.delay;
      add(dl.at, (t) =>
        other({ key: `${h.id}:shipment_delayed`, at: t, kind: "shipment_delayed", who: "supplier", shipment: s.id, visibility: "parties", note: dl.reason, meta: { shipmentId: s.id, newEta: dl.newEta }, audit: { action: "shipment.delayed", type: "Shipment", entity: s.id, before: { delayed: false }, after: { delayed: true, reason: dl.reason, newEta: dl.newEta } } }),
      );
    }
    if (s.buyerReminderAt) {
      const ra = s.buyerReminderAt;
      add(ra, (t) =>
        other({ key: `${h.id}:reminder_sent`, at: t, kind: "reminder_sent", who: "supplier", shipment: s.id, visibility: "parties", meta: { recipient: "buyer", shipmentId: s.id }, audit: { action: "order.reminded", type: "Order", entity: h.id, after: { recipient: "buyer" } } }),
      );
    }
  }
  for (const x of h.explicit ?? []) add(x.at, (t) => status(x.to, t, x.who));
  if (h.hold) {
    const ho = h.hold;
    add(ho.at, (t) => status("on_hold", t, "ops", { note: ho.reason, after: { reason: ho.reason } }));
  }
  if (h.confirm) {
    const c = h.confirm;
    add(c.at, (t) => {
      other({
        key: `${h.id}:${c.auto ? "auto_confirmed" : "delivery_confirmed"}`,
        at: t,
        kind: c.auto ? "auto_confirmed" : "delivery_confirmed",
        who: c.auto ? "system" : "buyer",
        visibility: "parties",
        audit: { action: c.auto ? "order.auto_confirmed" : "order.delivery_confirmed", type: "Order", entity: h.id, after: { status: "delivered", deliveryConfirmedAt: t.toISOString(), autoConfirmed: c.auto } },
      });
      if (!h.payments) return;
      payment = "pending_clearance";
      other({
        key: `${h.id}:payment:pending_clearance`,
        at: t,
        kind: "payment_status",
        who: "system",
        visibility: "parties",
        meta: { paymentStatus: "pending_clearance" },
        audit: { action: "payment.pending_clearance", type: "Payment", entity: `pay:${h.id}`, before: { status: "awaiting" }, after: { status: "pending_clearance" }, meta: { triggeredBy: c.auto ? null : buyerUser(h.buyer), orderPublicId: h.id } },
      });
    });
  }
  if (h.cleared) {
    const c = h.cleared;
    add(c.at, (t) => status("payment_cleared", t, c.who));
  }
  if (h.completed) {
    const c = h.completed;
    add(c.at, (t) => status("completed", t, c.who));
  }
  if (h.cancel) {
    const c = h.cancel;
    add(c.at, (t) => status("cancelled", t, c.by, { note: c.reason, after: { reason: c.reason } }));
  }

  // Stable sort by time; same-instant happenings keep their listed order and get +1 ms each.
  hs.map((x, i) => ({ ...x, i, t: d(x.at).getTime() }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .forEach((x, n, arr) => {
      seq = n > 0 && arr[n - 1]!.t === x.t ? seq + 1 : 0;
      const before = entries.length;
      x.run(new Date(x.t + seq * 10));
      // Every entry of one happening after the first is 1 ms later, so the timeline order is total.
      for (let j = before + 1; j < entries.length; j++) {
        const prev = entries[j - 1]!.at.getTime();
        if (entries[j]!.at.getTime() <= prev) entries[j]!.at = new Date(prev + 1);
      }
    });
  if (cur !== h.status) throw new Error(`seed: ${h.id} history ends in ${cur}, expected ${h.status}`);
  return { entries, firstAt, final: cur, deliveredAt, shipmentStatus: shp, payment };
}

// ---- actors -----------------------------------------------------------------------------------------------------

function actorOf(h: Hist, who: Who): { id: string | null; role: string; kind: "buyer" | "supplier" | "staff" | "system"; company: string | null } {
  switch (who) {
    case "buyer":
      return { id: buyerUser(h.buyer), role: "buyer:owner", kind: "buyer", company: uid(h.buyer) };
    case "supplier":
      return { id: supUser(h.supplier), role: "supplier:owner", kind: "supplier", company: uid(h.supplier) };
    case "logistics":
      return { id: shafiq, role: "supplier:logistics", kind: "supplier", company: uid(h.supplier) };
    case "ops":
      return { id: rafiq, role: "operations", kind: "staff", company: null };
    case "finance":
      return { id: nusrat, role: "finance", kind: "staff", company: null };
    default:
      return { id: null, role: "system", kind: "system", company: null };
  }
}

// ---- public ids -------------------------------------------------------------------------------------------------

const TABLE = { ORD: "orders", SHP: "shipments", DSP: "disputes", STL: "settlements", INV: "invoices", TKT: "tickets" } as const;

/** Seed public IDs already held by another row: those rows go in without one (the database issues a free number). */
export async function takenIds(db: Db, prefix: keyof typeof TABLE, ids: string[]): Promise<Set<string>> {
  await raiseCounterAbove(db, prefix, ids);
  const rows = await db.$queryRawUnsafe<{ id: string; public_id: string }[]>(
    `SELECT id::text, public_id FROM ${TABLE[prefix]} WHERE public_id = ANY($1::text[])`,
    ids,
  );
  const taken = new Set(rows.filter((r) => r.id !== uid(r.public_id)).map((r) => r.public_id));
  if (taken.size) log(`${TABLE[prefix]} renumbered (id taken)`, taken.size);
  return taken;
}
export const pid = (taken: Set<string>, id: string) => (taken.has(id) ? {} : { publicId: id });

export async function publicIds(db: Db, table: string, keys: string[]): Promise<Map<string, string>> {
  const rows = await db.$queryRawUnsafe<{ id: string; public_id: string }[]>(
    `SELECT id::text, public_id FROM ${table} WHERE id = ANY($1::uuid[])`,
    keys.map((k) => uid(k)),
  );
  const byId = new Map(rows.map((r) => [r.id, r.public_id]));
  return new Map(keys.filter((k) => byId.has(uid(k))).map((k) => [k, byId.get(uid(k))!]));
}

// ---- files ------------------------------------------------------------------------------------------------------

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "database", "seed", "assets");

export type FileSpec = {
  key: string;
  purpose:
    | "order_document"
    | "shipment_document"
    | "delivery_photo"
    | "order_message_attachment"
    | "delivery_evidence"
    // M5 purposes (scope §6 S10, ADR-009 item 3 M5 amendment); seeded by money-support.ts
    | "dispute_evidence"
    | "invoice_document"
    | "ticket_attachment";
  png?: boolean;
  name: string;
  owner: string;
  company: { kind: "buyer" | "supplier"; id: string } | null;
  attachedType: string;
  attachedId: string;
  at: Date;
};

/**
 * One private file per seeded order file (ADR-009 item 3 purposes, M4 S10), bytes put through the environment's
 * driver like the verification documents (files.ts). Without a driver the rows still exist (local driver) so the
 * references stay valid; UPL-05 then has no bytes to serve, as for every other seed file in that environment.
 */
export async function seedFiles(db: Db, files: FileSpec[], label = "order files"): Promise<void> {
  const driver = seedStorageDriver();
  const pdf = readFileSync(join(ASSETS, "sample-document.pdf"));
  const png = readFileSync(join(ASSETS, "sample-photo.png"));
  const rows: Prisma.FileObjectCreateManyInput[] = [];
  for (const f of files) {
    const bytes = f.png ? png : pdf;
    const ext = f.png ? ".png" : ".pdf";
    const id = uid(`file:${f.key}`);
    const storageKey = `private/${f.purpose}/${id}${ext}`;
    if (driver) await putSeedFile(driver, storageKey, bytes, f.png ? "image/png" : "application/pdf");
    rows.push({
      id,
      storageKey,
      driver: driver ?? "local",
      visibility: "private",
      mime: f.png ? "image/png" : "application/pdf",
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalName: `${f.name}${ext}`,
      purpose: f.purpose,
      status: "attached",
      ownerId: f.owner,
      companyKind: f.company?.kind ?? null,
      companyId: f.company?.id ?? null,
      attachedType: f.attachedType,
      attachedId: f.attachedId,
      createdAt: f.at,
      updatedAt: f.at,
    });
  }
  await insertMany(`${label} (${driver ?? "rows only"})`, rows, (batch) => db.fileObject.createMany({ skipDuplicates: true, data: batch }));
}

// ---- main -------------------------------------------------------------------------------------------------------

export async function seedFulfilment(db: Db): Promise<void> {
  await seedCarriers(db);
  await seedSuspendedSupplier(db);

  // M5 orders (ORD-24060..24069, seed/data/money-support.ts) go through the same order, shipment and timeline path;
  // their payment rows and payment history are written by money-support.ts (T5-05).
  const ORDER_DEFS = [...M4_ORDERS, ...M5_ORDERS];
  const m4 = ORDER_DEFS.map((o) => ({ def: o, h: m4History(o) }));
  const built = new Map(m4.map(({ def, h }) => [def.id, build(h)]));

  // ---- orders + items ------------------------------------------------------------------------------------------
  const ordTaken = await takenIds(db, "ORD", ORDER_DEFS.map((o) => o.id));
  await insertMany("orders (M4, M5)", ORDER_DEFS, (rows) =>
    db.order.createMany({
      skipDuplicates: true,
      data: rows.map((o) => {
        const b = built.get(o.id)!;
        const total = BigInt(o.qty) * BigInt(o.price);
        const created = d(o.draftAt ?? o.submittedAt!);
        const submitted = o.submittedAt ? d(o.submittedAt) : null;
        const last = b.entries.filter((e) => e.kind === "status_changed").at(-1)!.at;
        const updated = b.entries.reduce((m, e) => (e.at > m ? e.at : m), created);
        const delivered = b.deliveredAt ?? null;
        return {
          id: uid(o.id),
          ...pid(ordTaken, o.id),
          buyerCompanyId: uid(o.buyer),
          supplierId: uid(o.supplier),
          createdById: buyerUser(o.buyer),
          placedByUserId: submitted ? buyerUser(o.buyer) : null, // Drafts: nobody placed it yet (D5)
          status: o.status,
          subtotalMinor: total,
          shippingCostMinor: 0n,
          totalMinor: total,
          currency: o.cur ?? "USD",
          fxRateToUsd: o.fx ?? "1",
          incoterm: o.incoterm,
          paymentTerms: o.terms,
          shipTo: o.status === "draft" ? undefined : { city: o.to.city, country: o.to.country, note: "Fictional sample address" },
          buyerPoNumber: o.po ?? null,
          hasOpenDispute: Boolean(o.dispute) || Boolean(o.hasOpenDispute),
          statusChangedAt: last,
          submittedAt: submitted,
          acceptanceDeadline: submitted ? (o.extend ? d(o.extend.to) : addDays(submitted, 5)) : null,
          deadlineExtendedAt: o.extend ? d(o.extend.at) : null,
          deadlineExtendedById: o.extend ? rafiq : null,
          deadlineExtendedReason: o.extend?.reason ?? null,
          acceptedAt: b.firstAt.accepted ?? null,
          rejectReason: o.reject?.reason ?? null,
          rejectedAt: o.reject ? d(o.reject.at) : null,
          rejectedById: o.reject ? supUser(o.supplier) : null,
          processingStartedAt: b.firstAt.processing ?? null,
          readyAt: b.firstAt.ready_for_shipment ?? null,
          shippedAt: b.firstAt.shipped ?? null,
          deliveredAt: delivered,
          autoConfirmDueAt: delivered ? addDays(delivered, 7) : null,
          deliveryConfirmedAt: o.confirm ? d(o.confirm.at) : null,
          autoConfirmed: o.confirm?.auto ?? false,
          deliveryCondition: o.confirm?.condition ?? null,
          deliveryPhotoFileId: null, // set below once its file row exists (FK)
          clearanceEligibleAt: o.confirm ? addDays(d(o.confirm.at), 3) : null,
          clearedAt: o.cleared ? d(o.cleared.at) : null,
          completedAt: o.completed ? d(o.completed.at) : null,
          cancelledAt: o.cancel ? d(o.cancel.at) : null,
          cancelReason: o.cancel?.reason ?? null,
          cancelledById: o.cancel && o.cancel.by !== "system" ? actorOf(m4History(o), o.cancel.by).id : null,
          onHoldFromStatus: o.hold ? (b.entries.filter((e) => e.kind === "status_changed").at(-1)!.from as OrderStatus) : null,
          onHoldReason: o.hold?.reason ?? null,
          onHoldAt: o.hold ? d(o.hold.at) : null,
          createdAt: created,
          updatedAt: updated,
        };
      }),
    }),
  );
  // A seed order the database refused (e.g. a Draft for the same buyer and supplier already created by a test on a
  // shared database, orders_one_draft_per_supplier_uq) is skipped together with everything that hangs off it.
  const present = new Set(
    (await db.order.findMany({ where: { id: { in: ORDER_DEFS.map((o) => uid(o.id)) } }, select: { id: true } })).map((r) => r.id),
  );
  const live = ORDER_DEFS.filter((o) => present.has(uid(o.id)));
  if (live.length !== ORDER_DEFS.length) log("M4/M5 orders skipped (conflict)", ORDER_DEFS.length - live.length);

  await insertMany("order items (M4)", live, (rows) =>
    db.orderItem.createMany({
      skipDuplicates: true,
      data: rows.map((o) => ({
        id: uid(`item:${o.id}:1`),
        orderId: uid(o.id),
        productId: o.product ? uid(o.product) : null,
        position: 0,
        name: o.item,
        specs: { note: o.product ? "Per the supplier's product listing" : "Per the supplier's offer (no listed product)" },
        quantity: o.qty,
        unit: o.unit,
        unitPriceMinor: BigInt(o.price),
        lineTotalMinor: BigInt(o.qty) * BigInt(o.price),
      })),
    }),
  );

  // ---- shipments + events --------------------------------------------------------------------------------------
  const withShip = live.filter((o) => o.shipment);
  const shpTaken = await takenIds(db, "SHP", withShip.map((o) => o.shipment!.id));
  await insertMany("shipments (M4)", withShip, (rows) =>
    db.shipment.createMany({
      skipDuplicates: true,
      data: rows.map((o) => {
        const s = o.shipment!;
        const b = built.get(o.id)!;
        const last = s.events.at(-1)!;
        const delivered = last[0] === "delivered" ? d(last[1]) : null;
        return {
          id: uid(s.id),
          ...pid(shpTaken, s.id),
          orderId: uid(o.id),
          method: s.method,
          carrier: s.carrier,
          carrierId: s.carrierCode ? uid(`carrier:${s.carrierCode}`) : null,
          trackingNumber: s.tracking,
          trackingAddedAt: s.trackingAt ? d(s.trackingAt) : null,
          containerNo: s.container ?? null,
          vessel: s.vessel ?? null,
          origin: s.origin,
          destination: s.dest,
          etd: d(s.etd),
          dispatchDate: s.events.some((e) => e[0] === "picked_up") ? d(s.etd) : null,
          eta: d(s.eta),
          status: b.shipmentStatus!,
          // BR-SHP-02: shipped (picked up or later) and still no tracking number.
          missingTracking: !s.tracking && b.shipmentStatus !== "ready" && b.shipmentStatus !== "booked",
          delayed: Boolean(s.delay),
          delayReason: s.delay?.reason ?? null,
          newEta: s.delay ? d(s.delay.newEta) : null,
          delayedAt: s.delay ? d(s.delay.at) : null,
          deliveredAt: delivered,
          deliveryCondition: delivered ? (s.cond ?? o.confirm?.condition ?? null) : null,
          lastBuyerReminderAt: s.buyerReminderAt ? d(s.buyerReminderAt) : null,
          createdAt: d(s.events[0]![1]),
          updatedAt: d([...s.events.map((e) => e[1]), s.delay?.at ?? "", s.buyerReminderAt ?? ""].sort().at(-1)!),
        };
      }),
    }),
  );
  const shipEvents = withShip.flatMap((o) =>
    o.shipment!.events.map((e, i) => ({
      id: uid(`evt:${o.shipment!.id}:${i}`),
      shipmentId: uid(o.shipment!.id),
      status: e[0],
      location: e[2],
      occurredAt: d(e[1]),
      source: e[3],
      note: e[4] ?? null,
      createdById: e[3] === "admin" ? rafiq : e[3] === "system" ? null : supUser(o.supplier),
      createdAt: d(e[1]),
      updatedAt: d(e[1]),
    })),
  );
  await insertMany("shipment events (M4)", shipEvents, (rows) => db.shipmentEvent.createMany({ skipDuplicates: true, data: rows }));

  // ---- payment tracking records (D1): one `awaiting` row from acceptance, `pending_clearance` after confirmation --
  const paid = live.filter((o) => built.get(o.id)!.payment);
  await insertMany("payments (M4, D1)", paid, (rows) =>
    db.payment.createMany({
      skipDuplicates: true,
      data: rows.map((o) => {
        const b = built.get(o.id)!;
        return {
          id: uid(`pay:${o.id}`),
          orderId: uid(o.id),
          amountMinor: BigInt(o.qty) * BigInt(o.price),
          receivedAmountMinor: 0n,
          currency: o.cur ?? "USD",
          status: b.payment!,
          createdReason: "order_accepted" as const,
          methodNote: `${o.terms} (tracking only, D-24)`,
          clearanceEligibleAt: o.confirm ? addDays(d(o.confirm.at), 3) : null,
          createdAt: d(o.acceptedAt!),
          updatedAt: o.confirm ? d(o.confirm.at) : d(o.acceptedAt!),
        };
      }),
    }),
  );

  // ---- dispute on the order delivered 8 days ago (BR-DSP-02: holds auto-confirmation) ----------------------------
  const disputed = live.filter((o) => o.dispute);
  const dspTaken = await takenIds(db, "DSP", disputed.map((o) => o.dispute!.id));
  await insertMany("disputes (M4)", disputed, (rows) =>
    db.dispute.createMany({
      skipDuplicates: true,
      data: rows.map((o) => ({
        id: uid(o.dispute!.id),
        ...pid(dspTaken, o.dispute!.id),
        orderId: uid(o.id),
        openedById: buyerUser(o.buyer),
        openedByKind: "buyer" as const,
        category: o.dispute!.category,
        description: o.dispute!.description,
        amountClaimedMinor: o.dispute!.claimedMinor,
        currency: o.cur ?? "USD",
        priority: "medium" as const,
        status: "open" as const,
        firstResponseDue: addDays(d(o.dispute!.at), 2),
        createdAt: d(o.dispute!.at),
        updatedAt: d(o.dispute!.at),
      })),
    }),
  );

  // ---- Ops order flags (S4, BR-ORD-23) and staff notes (S5) ------------------------------------------------------
  const flags = live.flatMap((o) => (o.flags ?? []).map((f) => ({ o, f })));
  await insertMany("order flags", flags, (rows) =>
    db.flagHit.createMany({
      skipDuplicates: true,
      data: rows.map(({ o, f }) => ({
        id: uid(`hit:${o.id}:${f.type}`),
        ruleId: null,
        targetType: "order" as const,
        targetId: uid(o.id),
        orderId: uid(o.id),
        orderFlagType: f.type,
        action: "flag" as const,
        severity: f.severity,
        reason: f.reason,
        createdById: rafiq,
        status: "open" as const,
        createdAt: d(f.at),
        updatedAt: d(f.at),
      })),
    }),
  );
  const notes = live.filter((o) => o.staffNote);
  await insertMany("order/shipment staff notes", notes, (rows) =>
    db.tradeNote.createMany({
      skipDuplicates: true,
      data: rows.map((o) => ({
        id: uid(`tradenote:${o.id}:1`),
        orderId: o.staffNote!.onShipment ? null : uid(o.id),
        shipmentId: o.staffNote!.onShipment ? uid(o.shipment!.id) : null,
        authorId: rafiq,
        authorRole: "operations",
        body: o.staffNote!.body,
        createdAt: d(o.staffNote!.at),
        updatedAt: d(o.staffNote!.at),
      })),
    }),
  );

  // ---- files, documents, messages ------------------------------------------------------------------------------
  const allOrders = new Map<string, { buyer: string; supplier: string }>([
    ...SPEC11_ORDERS.map((o) => [o.id, { buyer: o.buyer, supplier: o.supplier }] as const),
    ...live.map((o) => [o.id, { buyer: o.buyer, supplier: o.supplier }] as const),
  ]);
  const docs = M4_DOCUMENTS.filter((x) => allOrders.has(x.order));
  const uploader = (x: (typeof docs)[number]) => {
    const p = allOrders.get(x.order)!;
    if (x.by === "buyer") return { id: buyerUser(p.buyer), company: { kind: "buyer" as const, id: uid(p.buyer) } };
    return { id: x.by === "logistics" ? shafiq : supUser(p.supplier), company: { kind: "supplier" as const, id: uid(p.supplier) } };
  };
  const files: FileSpec[] = docs.map((x) => ({
    key: `doc:${x.key}`,
    purpose: x.shipment ? "shipment_document" : "order_document",
    name: (x.label ?? x.kind).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    owner: uploader(x).id,
    company: uploader(x).company,
    attachedType: "Document",
    attachedId: uid(`doc:${x.key}`),
    at: d(x.at),
  }));
  for (const o of live.filter((x) => x.confirm?.photo))
    files.push({ key: `${o.id}:delivery_photo`, purpose: "delivery_photo", png: true, name: "delivery-photo", owner: buyerUser(o.buyer), company: { kind: "buyer", id: uid(o.buyer) }, attachedType: "Order", attachedId: uid(o.id), at: d(o.confirm!.at) });
  const msgs = M4_ORDER_MESSAGES.filter((m) => present.has(uid(m.order)));
  for (const m of msgs.filter((x) => x.attach)) {
    const p = allOrders.get(m.order)!;
    const sender = m.from === "buyer" ? buyerUser(p.buyer) : supUser(p.supplier);
    files.push({ key: `msg:${m.order}:${m.k}`, purpose: "order_message_attachment", name: "updated-vessel-schedule", owner: sender, company: { kind: m.from, id: uid(m.from === "buyer" ? p.buyer : p.supplier) }, attachedType: "Message", attachedId: uid(`msg:${m.order}:${m.k}`), at: d(m.at) });
  }
  // Operations delivery evidence for the evidenced "mark delivered" of SHP-7732 (ORD-23987, ASHP-05, BR-ORD-15).
  files.push({ key: "SHP-7732:delivery_evidence", purpose: "delivery_evidence", png: true, name: "consignee-receipt", owner: rafiq, company: null, attachedType: "Shipment", attachedId: uid("SHP-7732"), at: d("2026-11-27T10:00:00Z") });
  await seedFiles(db, files);
  // The buyer's delivery photo (ORD-08): set once its file row exists, only while still empty.
  for (const o of live.filter((x) => x.confirm?.photo))
    await db.order.updateMany({ where: { id: uid(o.id), deliveryPhotoFileId: null }, data: { deliveryPhotoFileId: uid(`file:${o.id}:delivery_photo`) } });
  await db.shipment.updateMany({
    where: { id: uid("SHP-7732"), deliveryEvidenceFileIds: { isEmpty: true } },
    data: { deliveryEvidenceFileIds: [uid("file:SHP-7732:delivery_evidence")] },
  });

  await insertMany("order documents", docs, (rows) =>
    db.document.createMany({
      skipDuplicates: true,
      data: rows.map((x) => ({
        id: uid(`doc:${x.key}`),
        ownerType: x.shipment ? ("shipment" as const) : ("order" as const),
        ownerId: uid(x.shipment ?? x.order),
        kind: x.kind,
        label: x.label ?? null,
        fileObjectId: uid(`file:doc:${x.key}`),
        fileName: `${(x.label ?? x.kind).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`,
        sizeBytes: readFileSync(join(ASSETS, "sample-document.pdf")).length,
        number: x.number ?? null,
        visibility: "private" as const,
        uploadedById: uploader(x).id,
        version: x.version ?? 1,
        supersedesId: x.supersedes ? uid(`doc:${x.supersedes}`) : null,
        createdAt: d(x.at),
        updatedAt: d(x.at),
      })),
    }),
  );
  await insertMany("order messages (M4)", msgs, (rows) =>
    db.message.createMany({
      skipDuplicates: true,
      data: rows.map((m) => {
        const p = allOrders.get(m.order)!;
        return {
          id: uid(`msg:${m.order}:${m.k}`),
          threadType: "order" as const,
          threadId: uid(m.order),
          senderId: m.from === "buyer" ? buyerUser(p.buyer) : supUser(p.supplier),
          body: m.body,
          attachmentFileIds: m.attach ? [uid(`file:msg:${m.order}:${m.k}`)] : [],
          readAt: m.k === "3" ? null : addDays(d(m.at), 0.125), // the last message is still unread by the supplier
          createdAt: d(m.at),
          updatedAt: d(m.at),
        };
      }),
    }),
  );

  // ---- spec 11 repairs, then timeline + audit for every order ----------------------------------------------------
  const spec = spec11Histories();
  for (const h of spec) built.set(h.id, build(h));
  await repairSpec11(db, spec, built);
  await seedTimeline(db, [...spec, ...live.map((o) => m4History(o))], built, docs, flags, notes);
}

async function seedCarriers(db: Db): Promise<void> {
  const at = addDays(new Date("2026-11-29T09:00:00Z"), -60);
  await insertMany("carriers", SEED_CARRIERS, (rows) =>
    db.carrier.createMany({
      skipDuplicates: true,
      data: rows.map((c, i) => ({
        id: uid(`carrier:${c.code}`),
        code: c.code,
        name: c.name,
        modes: c.modes,
        trackingUrlTemplate: c.template,
        active: true,
        position: i,
        createdAt: at,
        updatedAt: at,
      })),
    }),
  );
}

async function seedSuspendedSupplier(db: Db): Promise<void> {
  const s = M4_SUSPENDED_SUPPLIER;
  const [taken] = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM supplier_companies WHERE public_id = ${s.id} AND id <> ${uid(s.id)}::uuid`;
  if (taken && taken.n > 0n) throw new Error(`seed: ${s.id} is already used by another supplier`);
  await raiseCounterAbove(db, "SUP", [s.id]);
  const created = d("2026-05-20T09:00:00Z");
  await db.supplierCompany.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid(s.id),
        publicId: s.id,
        legalName: s.legalName,
        slug: s.slug,
        companyType: "manufacturer",
        establishedYear: s.since,
        employeeCount: s.staff,
        employeeRange: employeeRangeFor(s.staff),
        country: "BD",
        division: s.division,
        district: s.district,
        area: s.area,
        postcode: s.postcode,
        address: `${s.area}, ${s.district}`,
        registrationNo: "C-119022",
        mainCategories: categoryIdsFor(s.categories),
        mainProducts: [...s.products],
        exportMarkets: [...s.markets],
        certifications: [],
        about: `${s.legalName} (fictional sample company) makes ${s.products.join(", ").toLowerCase()} in ${s.district}, Bangladesh.`,
        photoUrls: [],
        verificationLevel: "verified",
        status: "suspended",
        contactVisibility: "buyers_only",
        contactName: s.owner.name,
        contactDesignation: "Managing Director",
        contactEmail: s.owner.email,
        onboardingStep: 8,
        onboardingCompletedAt: created,
        createdAt: created,
        updatedAt: d(s.suspendedAt),
      },
    ],
  });
  await db.membership.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid(`mem:${s.owner.email}`),
        userId: SUP1022_OWNER,
        companyKind: "supplier",
        supplierCompanyId: uid(s.id),
        role: "owner",
        createdAt: created,
        updatedAt: created,
      },
    ],
  });
  await db.auditLog.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid(`audit:m4:${s.id}:suspended`),
        actorId: rafiq,
        actorRole: "operations",
        action: "supplier_company.suspended",
        entityType: "SupplierCompany",
        entityId: uid(s.id),
        entityPublicId: s.id,
        before: { status: "active" },
        after: { status: "suspended", reason: s.suspendReason },
        metadata: { seed: true, fictional: true },
        createdAt: d(s.suspendedAt),
      },
    ],
  });
  log("suspended supplier (M4)", 1);
}

/** Converges spec 11 rows (fresh or seeded before M4) on the M4 shape. Every update is guarded. */
async function repairSpec11(db: Db, spec: Hist[], built: Map<string, Built>): Promise<void> {
  let n = 0;
  for (const h of spec) {
    const b = built.get(h.id)!;
    const id = uid(h.id);
    const fill = async (col: "processingStartedAt" | "readyAt" | "shippedAt" | "autoConfirmDueAt", v: Date | undefined) => {
      if (!v) return;
      n += (await db.order.updateMany({ where: { id, [col]: null }, data: { [col]: v } })).count;
    };
    await fill("processingStartedAt", b.firstAt.processing);
    await fill("readyAt", b.firstAt.ready_for_shipment);
    await fill("shippedAt", b.firstAt.shipped);
    await fill("autoConfirmDueAt", b.deliveredAt ? addDays(b.deliveredAt, 7) : undefined);
  }
  for (const s of SEED_SHIPS) {
    const id = uid(s.id);
    const code = { Maersk: "maersk", MSC: "msc", "Hapag-Lloyd": "hapag-lloyd", "CMA CGM": "cma-cgm" }[s.carrier];
    if (code) n += (await db.shipment.updateMany({ where: { id, carrierId: null }, data: { carrierId: uid(`carrier:${code}`) } })).count;
    const ev = liveEvents(s);
    if (s.tracking) n += (await db.shipment.updateMany({ where: { id, trackingAddedAt: null }, data: { trackingAddedAt: d(ev[0]![2]) } })).count;
    // Shipments start in `ready` (D4): created_at was the first listed event before the M4 steps were added.
    const oldCreated = d(s.events[0]![2]);
    const newCreated = d(ev[0]![2]);
    if (oldCreated.getTime() !== newCreated.getTime())
      n += (await db.shipment.updateMany({ where: { id, createdAt: oldCreated }, data: { createdAt: newCreated } })).count;
    // Events: no carrier feed in V1 (D-02, CTO D2); the recorded author is the supplier, or Operations (ASHP-05).
    for (const [i, e] of s.events.entries()) {
      if (e[0] === "preparing") continue;
      const evId = uid(`evt:${s.id}:${i}`);
      n += (await db.shipmentEvent.updateMany({ where: { id: evId, source: "carrier" }, data: { source: e[3], createdById: seedEventAuthor(s, e) } })).count;
      n += (await db.shipmentEvent.updateMany({ where: { id: evId, createdById: null, source: { in: ["supplier", "admin"] } }, data: { createdById: seedEventAuthor(s, e) } })).count;
    }
  }
  // The pre-M4 SHP-7731 `preparing` event (shipments are created in `ready`, D4).
  n += (await db.shipmentEvent.deleteMany({ where: { id: uid("evt:SHP-7731:0"), status: "preparing" } })).count;
  // ORD-24002 is still Pending Supplier Acceptance: no payment record before acceptance (D1). Only the untouched seed row.
  n += (
    await db.payment.deleteMany({
      where: { id: uid("pay:ORD-24002"), status: "awaiting", receivedAmountMinor: 0n, order: { status: "pending_supplier_acceptance" } },
    })
  ).count;
  if (n) log("spec 11 M4 repairs", n);
}

async function seedTimeline(
  db: Db,
  hists: Hist[],
  built: Map<string, Built>,
  docs: typeof M4_DOCUMENTS,
  flags: { o: M4OrderDef; f: NonNullable<M4OrderDef["flags"]>[number] }[],
  notes: M4OrderDef[],
): Promise<void> {
  const present = new Set((await db.order.findMany({ where: { id: { in: hists.map((h) => uid(h.id)) } }, select: { id: true } })).map((r) => r.id));
  const ord = await publicIds(db, "orders", hists.map((h) => h.id));
  const shpKeys = hists.flatMap((h) => (h.shipment ? [h.shipment.id] : []));
  const shp = await publicIds(db, "shipments", shpKeys);
  const pubOf = (type: string, key: string) => (type === "Order" ? ord.get(key) : type === "Shipment" ? shp.get(key) : null) ?? null;

  const events: Prisma.OrderEventCreateManyInput[] = [];
  const audits: Prisma.AuditLogCreateManyInput[] = [];
  const histOf = new Map(hists.map((h) => [h.id, h]));
  const push = (h: Hist, e: Entry) => {
    const a = actorOf(h, e.who);
    const meta: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(e.meta ?? {})) {
      // metadata carries public ids only (ADR-010 item 5)
      if (k === "shipmentId" && typeof v === "string") meta[k] = shp.get(v) ?? v;
      else meta[k] = v;
    }
    events.push({
      id: uid(`oev:${e.key}`),
      orderId: uid(h.id),
      shipmentId: e.shipment ? uid(e.shipment) : null,
      kind: e.kind,
      fromStatus: e.kind === "status_changed" ? (e.from ?? null) : null,
      toStatus: e.kind === "status_changed" ? e.to! : null,
      actorKind: a.kind,
      actorId: a.id,
      actorCompanyId: a.company,
      visibility: e.visibility,
      note: e.note ?? null,
      metadata: meta as Prisma.InputJsonValue,
      occurredAt: e.at,
      createdAt: e.at,
    });
    if (e.audit) {
      audits.push({
        id: uid(`audit:m4:${e.key}`),
        actorId: a.id,
        actorRole: a.role,
        action: e.audit.action,
        entityType: e.audit.type,
        entityId: uid(e.audit.entity),
        entityPublicId: pubOf(e.audit.type, e.audit.entity),
        before: (e.audit.before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: e.audit.after as Prisma.InputJsonValue,
        metadata: { seed: true, fictional: true, orderPublicId: ord.get(h.id) ?? h.id, ...(e.audit.meta ?? {}) } as Prisma.InputJsonValue,
        createdAt: e.at,
      });
    }
  };
  for (const h of hists) {
    if (!present.has(uid(h.id))) continue;
    for (const e of built.get(h.id)!.entries) push(h, e);
  }
  // Documents (ADR-010 item 4 "documents"; parties' timeline + audit).
  for (const x of docs) {
    const h = histOf.get(x.order);
    if (!h || !present.has(uid(h.id))) continue;
    const who: Who = x.by;
    push(h, {
      key: `${x.order}:document:${x.key}`,
      at: d(x.at),
      kind: "document_uploaded",
      who,
      shipment: x.shipment,
      visibility: "parties",
      meta: { documentId: uid(`doc:${x.key}`), kind: x.kind, ...(x.shipment ? { shipmentId: x.shipment } : {}), ...(x.version ? { version: x.version } : {}) },
      audit: {
        action: x.shipment ? "shipment.document_added" : "order.document_added",
        type: x.shipment ? "Shipment" : "Order",
        entity: x.shipment ?? x.order,
        after: { documentId: uid(`doc:${x.key}`), kind: x.kind, label: x.label ?? null, version: x.version ?? 1 },
      },
    });
  }
  // Ops flags and staff notes: staff-only timeline kinds (ADR-010 item 5).
  for (const { o, f } of flags) {
    const h = histOf.get(o.id)!;
    push(h, {
      key: `${o.id}:flag_set:${f.type}`,
      at: d(f.at),
      kind: "flag_set",
      who: "ops",
      visibility: "staff",
      note: f.reason,
      meta: { flagType: f.type },
      audit: { action: "order.flagged", type: "Order", entity: o.id, after: { orderFlagType: f.type, flagStatus: "open", reason: f.reason }, meta: { flagHitId: uid(`hit:${o.id}:${f.type}`) } },
    });
  }
  for (const o of notes) {
    const h = histOf.get(o.id)!;
    const n = o.staffNote!;
    push(h, {
      key: `${o.id}:staff_note:1`,
      at: d(n.at),
      kind: "staff_note",
      who: "ops",
      shipment: n.onShipment ? o.shipment!.id : undefined,
      visibility: "staff",
      note: n.body,
      audit: n.onShipment
        ? { action: "shipment.note_added", type: "Shipment", entity: o.shipment!.id, after: { tradeNoteId: uid(`tradenote:${o.id}:1`) } }
        : { action: "order.note_added", type: "Order", entity: o.id, after: { tradeNoteId: uid(`tradenote:${o.id}:1`) } },
    });
  }
  // Dispute opened on ORD-24047 (has_open_dispute; the dispute workflow itself is M5).
  for (const h of hists) {
    const o = M4_ORDERS.find((x) => x.id === h.id);
    if (!o?.dispute || !present.has(uid(h.id))) continue;
    audits.push({
      id: uid(`audit:m4:${o.dispute.id}:opened`),
      actorId: buyerUser(o.buyer),
      actorRole: "buyer:owner",
      action: "dispute.opened",
      entityType: "Dispute",
      entityId: uid(o.dispute.id),
      entityPublicId: (await publicIds(db, "disputes", [o.dispute.id])).get(o.dispute.id) ?? null,
      after: { status: "open", orderPublicId: ord.get(o.id) ?? o.id },
      metadata: { seed: true, fictional: true },
      createdAt: d(o.dispute.at),
    });
  }
  await insertMany("order events (timeline)", events, (rows) => db.orderEvent.createMany({ skipDuplicates: true, data: rows }));
  await insertMany("audit log rows (M4)", audits, (rows) => db.auditLog.createMany({ skipDuplicates: true, data: rows }));
}
