/**
 * Pure helpers for the M4 order and shipment components (T4-13, T4-14). No React, no network. Shapes follow
 * docs/api/openapi.yaml (OrderCore, OrderLine, OrderEvent, ShipmentSummary, ShipmentEventEntry, OrderDocument) so
 * screens pass API objects with little mapping. Status names come from STATUS_MAP (spec 08) and the order lifecycle
 * from CLAUDE.md; money is minor units, never floats; dates display as `24 Nov 2026`.
 */
import type { OrderStatus, ShipmentStatus } from "@tenzen/shared";
import { formatDate } from "@tenzen/shared";
import { getStatus } from "../status";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/* ------------------------------------------------------------- Lifecycle */
/** The fixed 10-step order lifecycle (CLAUDE.md, spec 08 §B). */
export const ORDER_LIFECYCLE = [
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
] as const satisfies readonly OrderStatus[];
export type LifecycleStatus = (typeof ORDER_LIFECYCLE)[number];

/** Side states: Cancelled, Rejected, On Hold (Disputed is a flag, not a state). */
export const ORDER_SIDE_STATES = [
  "cancelled",
  "rejected",
  "on_hold",
] as const satisfies readonly OrderStatus[];
export type OrderSideState = (typeof ORDER_SIDE_STATES)[number];

/** Badge text for a Pending Supplier Acceptance order past its deadline before CRON-04 runs (`effectiveStatus`, D12). */
export const EFFECTIVE_CANCELLED_LABEL = "Cancelled — not accepted in time";

export type LifecycleStepState =
  /** Reached and left. */
  | "done"
  /** Where the order is now. */
  | "current"
  /** The order is on hold at this step. */
  | "held"
  /** The order stopped here (cancelled / rejected). */
  | "stopped"
  /** Not reached yet. */
  | "upcoming"
  /** Will not be reached (after a cancel or reject). */
  | "skipped";

export interface LifecycleStep {
  status: LifecycleStatus;
  label: string;
  state: LifecycleStepState;
  /** When the step was reached (ISO), when known. */
  at: string | null;
}

export interface LifecycleInput {
  status: OrderStatus | string;
  /** `effectiveStatus` from the API: `cancelled` for an order past its acceptance deadline (D12). */
  effectiveStatus?: OrderStatus | string | null;
  /**
   * The lifecycle status the order was in before its side state: `onHold.fromStatus` for On Hold; for Cancelled and
   * Rejected the last step reached (defaults: Rejected → Pending Supplier Acceptance; Cancelled → the last step with a
   * date in `reachedAt`, else Draft).
   */
  fromStatus?: OrderStatus | string | null;
  /** When each step was reached (from `reachedAtFromOrder`). */
  reachedAt?: Partial<Record<LifecycleStatus, string | null | undefined>>;
}

const isLifecycle = (s: string | null | undefined): s is LifecycleStatus =>
  !!s && (ORDER_LIFECYCLE as readonly string[]).includes(s);

/** The side state an order is in (taking the effective status into account), or null. */
export function orderSideState(
  status: string,
  effectiveStatus?: string | null,
): OrderSideState | null {
  const s = effectiveStatus && effectiveStatus !== status ? effectiveStatus : status;
  return (ORDER_SIDE_STATES as readonly string[]).includes(s) ? (s as OrderSideState) : null;
}

/** Step states for the lifecycle stepper. Pure: every rule here is spec 08 §B order, no business logic. */
export function lifecycleSteps(input: LifecycleInput): {
  steps: LifecycleStep[];
  side: OrderSideState | null;
  /** Index of the current / held / stopped step (-1 when none). */
  activeIndex: number;
} {
  const reached = input.reachedAt ?? {};
  const side = orderSideState(String(input.status), input.effectiveStatus ?? null);
  let anchor: LifecycleStatus;
  if (!side) {
    anchor = isLifecycle(String(input.status)) ? (input.status as LifecycleStatus) : "draft";
  } else if (isLifecycle(input.fromStatus)) {
    anchor = input.fromStatus;
  } else if (
    side === "rejected" ||
    (side === "cancelled" && input.status === "pending_supplier_acceptance")
  ) {
    anchor = "pending_supplier_acceptance";
  } else {
    const last = [...ORDER_LIFECYCLE].reverse().find((s) => reached[s]);
    anchor = last ?? "draft";
  }
  const ai = ORDER_LIFECYCLE.indexOf(anchor);
  const steps = ORDER_LIFECYCLE.map((status, i): LifecycleStep => {
    let state: LifecycleStepState;
    if (i < ai) state = "done";
    else if (i > ai) state = side === "cancelled" || side === "rejected" ? "skipped" : "upcoming";
    else if (side === "on_hold") state = "held";
    else if (side) state = "stopped";
    // Completed is terminal: shown as done (nothing comes after it).
    else state = status === "completed" ? "done" : "current";
    return { status, label: getStatus("order", status).label, state, at: reached[status] ?? null };
  });
  return { steps, side, activeIndex: ai };
}

/** OrderCore timestamps → when each lifecycle step was reached (statuses without a column stay unknown). */
export function reachedAtFromOrder(o: {
  createdAt?: string | null;
  submittedAt?: string | null;
  acceptedAt?: string | null;
  processingStartedAt?: string | null;
  readyAt?: string | null;
  shippedAt?: string | null;
  inTransitAt?: string | null;
  deliveredAt?: string | null;
  paymentClearedAt?: string | null;
  completedAt?: string | null;
}): Partial<Record<LifecycleStatus, string | null>> {
  return {
    draft: o.createdAt ?? null,
    pending_supplier_acceptance: o.submittedAt ?? null,
    accepted: o.acceptedAt ?? null,
    processing: o.processingStartedAt ?? null,
    ready_for_shipment: o.readyAt ?? null,
    shipped: o.shippedAt ?? null,
    in_transit: o.inTransitAt ?? null,
    delivered: o.deliveredAt ?? null,
    payment_cleared: o.paymentClearedAt ?? null,
    completed: o.completedAt ?? null,
  };
}

/* ------------------------------------------------------------- Deadlines */
export type OrderDeadlineKind = "auto_cancel" | "auto_confirm";
export type OrderDeadlineTone = "ok" | "soon" | "urgent" | "passed";

export interface OrderDeadlineState {
  tone: OrderDeadlineTone;
  /** Short text: "Auto-cancel in 4 days", "Auto-confirms in 2 days". */
  short: string;
  /** Sentence for a detail page. */
  sentence: string;
  /** The deadline date, `24 Nov 2026`. */
  date: string;
  remainingMs: number;
}

const inText = (ms: number) => {
  if (ms < HOUR) {
    const m = Math.max(1, Math.ceil(ms / MINUTE));
    return `${m} min`;
  }
  if (ms < DAY) return `${Math.ceil(ms / HOUR)} h`;
  const d = Math.ceil(ms / DAY);
  return `${d} day${d === 1 ? "" : "s"}`;
};

/**
 * Order deadline text (BR-ORD-05 auto-cancel 5 days after submit; BR-ORD-16 auto-confirm 7 days after delivery).
 * `soon` at 2 days or less, `urgent` under 24 h. Days round up so the text never understates the time left.
 * `viewer` words the auto-confirm sentence for the buyer ("if you take no action") or the supplier / staff.
 */
export function orderDeadlineState(
  kind: OrderDeadlineKind,
  at: string | Date,
  now: Date | number,
  viewer: "buyer" | "supplier" | "staff" = "buyer",
): OrderDeadlineState | null {
  const end = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(end.getTime())) return null;
  const t = typeof now === "number" ? now : now.getTime();
  const remainingMs = Math.max(0, end.getTime() - t);
  const date = formatDate(end);
  const tone: OrderDeadlineTone =
    remainingMs <= 0
      ? "passed"
      : remainingMs < DAY
        ? "urgent"
        : remainingMs <= 2 * DAY
          ? "soon"
          : "ok";
  if (kind === "auto_cancel") {
    if (tone === "passed")
      return {
        tone,
        remainingMs,
        date,
        short: "Not accepted in time",
        sentence: `The acceptance deadline passed on ${date}. The order is cancelled automatically.`,
      };
    const left = inText(remainingMs);
    return {
      tone,
      remainingMs,
      date,
      short: `Auto-cancel in ${left}`,
      sentence: `Auto-cancels on ${date} if the supplier has not accepted it (${left} left).`,
    };
  }
  if (tone === "passed")
    return {
      tone,
      remainingMs,
      date,
      short: "Auto-confirm due",
      sentence: `Delivery confirms automatically (due ${date}).`,
    };
  return {
    tone,
    remainingMs,
    date,
    short: `Auto-confirms in ${inText(remainingMs)}`,
    sentence:
      viewer === "buyer"
        ? `Delivery auto-confirms on ${date} if you take no action.`
        : `Delivery auto-confirms on ${date} unless the buyer confirms first.`,
  };
}

/* ------------------------------------------------------------- Money */
type MinorLike = bigint | number | string;
const big = (v: MinorLike | null | undefined): bigint | null =>
  v === null || v === undefined || v === "" ? null : BigInt(v);

/** Subtotal (sum of line totals) and total (+ shipping) in minor units. Exact bigint, never floats. */
export function orderTotals(
  lineTotals: readonly (MinorLike | null | undefined)[],
  shipping?: MinorLike | null,
): { subtotal: bigint; shipping: bigint; total: bigint } {
  let subtotal = 0n;
  for (const v of lineTotals) subtotal += big(v) ?? 0n;
  const ship = big(shipping) ?? 0n;
  return { subtotal, shipping: ship, total: subtotal + ship };
}

/* ------------------------------------------------------------- Labels */
/** BR-SHP-06 (09 Shipment.method). */
export const SHIPMENT_METHOD_LABELS = {
  sea_fcl: "Sea freight (FCL)",
  sea_lcl: "Sea freight (LCL)",
  air: "Air freight",
  courier: "Courier",
  road: "Road",
} as const;
export type ShipmentMethod = keyof typeof SHIPMENT_METHOD_LABELS;

/** BR-SHP-03 (05 §11). */
export const SHIPMENT_DELAY_REASON_LABELS = {
  port_congestion: "Port congestion",
  vessel_delay: "Vessel delay",
  customs: "Customs",
  weather: "Weather",
  production_delay: "Production delay",
  other: "Other",
} as const;
export type ShipmentDelayReason = keyof typeof SHIPMENT_DELAY_REASON_LABELS;

/** BR-ORD-14 / 04 §12. */
export const DELIVERY_CONDITIONS = {
  good: { label: "Good", hint: "Everything arrived as ordered." },
  damaged: { label: "Damaged", hint: "Some goods arrived damaged." },
  short: { label: "Short", hint: "Fewer goods arrived than ordered." },
} as const;
export type DeliveryCondition = keyof typeof DELIVERY_CONDITIONS;

/** OrderDocumentKind (04 §11, BR-ORD-21). */
export const ORDER_DOCUMENT_KIND_LABELS = {
  pi: "Proforma invoice",
  ci: "Commercial invoice",
  packing_list: "Packing list",
  bl: "Bill of lading",
  awb: "Air waybill",
  coo: "Certificate of origin",
  inspection: "Inspection report",
  other: "Other document",
} as const;
export type OrderDocumentKind = keyof typeof ORDER_DOCUMENT_KIND_LABELS;

/** A document's display name: the label for `other` ("Phytosanitary certificate"), else the kind. */
export function documentKindLabel(kind: string, label?: string | null): string {
  if (kind === "other" && label) return label;
  return (ORDER_DOCUMENT_KIND_LABELS as Record<string, string>)[kind] ?? kind;
}

export type SignalTone = "info" | "warning" | "error" | "neutral";

/** OrderSignal (CTO D3) labels for the exception chip. Text always carries the meaning; tone only supports it. */
export const ORDER_SIGNALS = {
  disputed: { label: "Disputed", tone: "error" },
  on_hold: { label: "On Hold", tone: "warning" },
  flagged: { label: "Flagged", tone: "warning" },
  supplier_suspended: { label: "Supplier suspended", tone: "warning" },
  shipment_delayed: { label: "Delayed", tone: "warning" },
  missing_tracking: { label: "Missing Tracking", tone: "warning" },
  shipment_exception: { label: "Exception", tone: "error" },
  awaiting_confirmation: { label: "Awaiting confirmation", tone: "info" },
  late_acceptance: { label: "Late acceptance", tone: "warning" },
  production_delay: { label: "Production delay", tone: "warning" },
  document_missing: { label: "Document missing", tone: "warning" },
  payment_exception: { label: "Payment exception", tone: "error" },
  delivery_issue: { label: "Delivery issue", tone: "error" },
} as const satisfies Record<string, { label: string; tone: SignalTone }>;
export type OrderSignal = keyof typeof ORDER_SIGNALS;

/* ------------------------------------------------------------- Events */
/** OrderEventKind (CTO D8): every kind `describeOrderEvent` words explicitly. */
export const ORDER_EVENT_KINDS = [
  "status_changed",
  "delivery_confirmed",
  "auto_confirmed",
  "shipment_created",
  "shipment_status",
  "shipment_delayed",
  "tracking_added",
  "document_uploaded",
  "progress_note",
  "deadline_extended",
  "deadline_warning",
  "reminder_sent",
  "payment_status",
  "flag_set",
  "flag_cleared",
  "staff_note",
  "nudge",
  "documents_unlocked",
  "shipment_reassigned",
] as const;

export interface OrderEventLike {
  kind: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  shipmentId?: string | null;
  shipmentStatus?: string | null;
  metadata?: Record<string, unknown> | null;
}

const orderLabel = (s: string | null | undefined) => (s ? getStatus("order", s).label : "");
const shipLabel = (s: string | null | undefined) => (s ? getStatus("shipment", s).label : "");
const meta = (e: OrderEventLike, k: string) => {
  const v = e.metadata?.[k];
  return typeof v === "string" ? v : null;
};

/** Verb-first title of an order timeline row (OrderEventKind). Unknown kinds fall back to a readable kind name. */
export function describeOrderEvent(e: OrderEventLike): string {
  switch (e.kind) {
    case "status_changed": {
      const to = e.toStatus;
      if (e.fromStatus === "on_hold" && to !== "on_hold")
        return `Hold released, back to ${orderLabel(to)}`;
      switch (to) {
        case "pending_supplier_acceptance":
          return "Order placed, awaiting supplier acceptance";
        case "accepted":
          return "Order accepted";
        case "rejected":
          return "Order rejected";
        case "cancelled":
          return "Order cancelled";
        case "processing":
          return "Processing started";
        case "ready_for_shipment":
          return "Marked ready for shipment";
        case "on_hold":
          return "Order put on hold";
        default:
          return `Status changed to ${orderLabel(to)}`;
      }
    }
    case "delivery_confirmed": {
      const c = meta(e, "condition");
      const label =
        c && c in DELIVERY_CONDITIONS ? DELIVERY_CONDITIONS[c as DeliveryCondition].label : null;
      return label ? `Delivery confirmed, condition ${label}` : "Delivery confirmed";
    }
    case "auto_confirmed":
      return "Delivery confirmed automatically after 7 days";
    case "shipment_created":
      return e.shipmentId ? `Shipment ${e.shipmentId} created` : "Shipment created";
    case "shipment_status":
      return e.shipmentStatus
        ? `Shipment status: ${shipLabel(e.shipmentStatus)}`
        : "Shipment updated";
    case "shipment_delayed": {
      const r = meta(e, "reason");
      const label =
        r && r in SHIPMENT_DELAY_REASON_LABELS
          ? SHIPMENT_DELAY_REASON_LABELS[r as ShipmentDelayReason]
          : null;
      return label ? `Shipment delayed: ${label}` : "Shipment delayed";
    }
    case "tracking_added":
      return "Tracking number added";
    case "document_uploaded": {
      const k = meta(e, "documentKind");
      return k ? `Document added: ${documentKindLabel(k, meta(e, "label"))}` : "Document added";
    }
    case "progress_note":
      return "Progress update";
    case "deadline_extended": {
      const d = meta(e, "newDeadline");
      return d ? `Acceptance deadline extended to ${safeDate(d)}` : "Acceptance deadline extended";
    }
    case "deadline_warning":
      return "Acceptance deadline reminder sent";
    case "reminder_sent":
      return "Reminder sent";
    case "payment_status": {
      // UX-14 (M4, T4-43): order-state and the seed write `paymentStatus`; `status` is the older key.
      const to = meta(e, "paymentStatus") ?? meta(e, "status");
      return `Payment status: ${to ? getStatus("payment", to).label : "updated"}`;
    }
    case "flag_set":
      return "Flag raised";
    case "flag_cleared":
      return "Flag cleared";
    case "staff_note":
      return "Staff note added";
    case "nudge":
      return "Nudge sent";
    case "documents_unlocked":
      return "Documents unlocked";
    case "shipment_reassigned":
      return "Shipment reassigned";
    default: {
      const t = e.kind.replace(/_/g, " ");
      return t.charAt(0).toUpperCase() + t.slice(1);
    }
  }
}

function safeDate(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : formatDate(d);
}

/** Event group for the timeline icon. */
export function orderEventGroup(
  kind: string,
): "status" | "shipment" | "document" | "note" | "delivery" | "staff" | "other" {
  if (kind === "status_changed" || kind === "payment_status" || kind === "deadline_extended")
    return "status";
  if (kind.startsWith("shipment") || kind === "tracking_added") return "shipment";
  if (kind === "document_uploaded" || kind === "documents_unlocked") return "document";
  if (kind === "progress_note" || kind === "reminder_sent" || kind === "deadline_warning")
    return "note";
  if (kind === "delivery_confirmed" || kind === "auto_confirmed") return "delivery";
  if (kind === "flag_set" || kind === "flag_cleared" || kind === "staff_note" || kind === "nudge")
    return "staff";
  return "other";
}

/* ------------------------------------------------------------- Documents */
export interface DocumentLike {
  id: string;
  kind: string;
  label?: string | null;
  uploadedAt: string;
}

/**
 * Version number of each document: documents of the same kind (and label, for `other`) are versions, the oldest is
 * v1 (BR-ORD-21; nothing is replaced while FF_ORDER_DOCUMENT_LOCKS is off, B-85).
 */
export function documentVersions(docs: readonly DocumentLike[]): Map<string, number> {
  const groups = new Map<string, DocumentLike[]>();
  for (const d of docs) {
    const key = documentGroupKey(d);
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const out = new Map<string, number>();
  for (const list of groups.values()) {
    [...list]
      .sort(
        (a, b) => Date.parse(a.uploadedAt) - Date.parse(b.uploadedAt) || a.id.localeCompare(b.id),
      )
      .forEach((d, i) => out.set(d.id, i + 1));
  }
  return out;
}

export const documentGroupKey = (d: { kind: string; label?: string | null }) =>
  d.kind === "other" ? `other:${(d.label ?? "").trim().toLowerCase()}` : d.kind;

/* ------------------------------------------------------------- Shipment forms */
export interface ShipmentEventDraft {
  status: string;
  /** `YYYY-MM-DD` */
  date: string;
  /** `HH:MM` (24 h, UTC) */
  time: string;
  location: string;
  note: string;
}

export type ShipmentEventErrors = Partial<Record<keyof ShipmentEventDraft, string>>;

/** The draft's instant (UTC), or null when date / time are incomplete or invalid. */
export function shipmentEventInstant(d: Pick<ShipmentEventDraft, "date" | "time">): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return null;
  const time = d.time && /^\d{2}:\d{2}$/.test(d.time) ? d.time : null;
  if (!time) return null;
  const t = new Date(`${d.date}T${time}:00Z`);
  return Number.isNaN(t.getTime()) ? null : t;
}

/**
 * ShipmentEventCreate checks (SSHP-05): a status is chosen, the time is not in the future (5 min skew) and not before
 * the latest event, location ≤ 200 and note ≤ 1000 characters. The server re-checks; texts never blame the person.
 */
export function validateShipmentEvent(
  d: ShipmentEventDraft,
  { now, latestAt }: { now: Date | number; latestAt?: string | null },
): ShipmentEventErrors {
  const e: ShipmentEventErrors = {};
  if (!d.status) e.status = "Choose the new shipment status.";
  if (!d.date) e.date = "Add the date of the event.";
  if (!d.time) e.time = "Add the time of the event.";
  const at = shipmentEventInstant(d);
  if (d.date && d.time && !at) e.date = "Use a date like 24 Nov 2026 and a time like 09:30.";
  if (at) {
    const t = typeof now === "number" ? now : now.getTime();
    if (at.getTime() > t + 5 * MINUTE) e.date = "The event can't be in the future.";
    else if (latestAt && at.getTime() < Date.parse(latestAt))
      e.date = `The event can't be before the latest one (${formatDate(latestAt)}).`;
  }
  if (d.location.trim().length > 200)
    e.location = "Shorten the location to 200 characters or fewer.";
  if (d.note.trim().length > 1000) e.note = "Shorten the note to 1000 characters or fewer.";
  return e;
}

export interface ShipmentDelayDraft {
  reason: string;
  /** `YYYY-MM-DD` */
  newEta: string;
  note: string;
}
export type ShipmentDelayErrors = Partial<Record<keyof ShipmentDelayDraft, string>>;

/** ShipmentDelayCreate checks (SSHP-06, BR-SHP-03): reason from the list, new ETA not before today (UTC), note 3–1000 and required for Other. */
export function validateShipmentDelay(
  d: ShipmentDelayDraft,
  { now }: { now: Date | number },
): ShipmentDelayErrors {
  const e: ShipmentDelayErrors = {};
  if (!d.reason || !(d.reason in SHIPMENT_DELAY_REASON_LABELS))
    e.reason = "Choose the reason for the delay.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.newEta)) e.newEta = "Add the new estimated arrival date.";
  else {
    const today = new Date(typeof now === "number" ? now : now.getTime())
      .toISOString()
      .slice(0, 10);
    if (d.newEta < today) e.newEta = "The new arrival date can't be in the past.";
  }
  const n = d.note.trim();
  if (d.reason === "other" && !n) e.note = "Describe the delay when the reason is Other.";
  else if (n && n.length < 3) e.note = "Add a few more words: at least 3 characters.";
  else if (n.length > 1000) e.note = "Shorten the note to 1000 characters or fewer.";
  return e;
}

/** The ETA a person sees: the reported new ETA wins over the original one. */
export function effectiveEta(s: { eta?: string | null; newEta?: string | null }): string | null {
  return s.newEta ?? s.eta ?? null;
}

/** Shipment statuses in machine order (for "next status" pickers). */
export function shipmentStatusLabel(s: ShipmentStatus | string): string {
  return getStatus("shipment", s).label;
}
