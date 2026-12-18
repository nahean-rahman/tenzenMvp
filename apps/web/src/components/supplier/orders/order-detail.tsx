"use client";
// WF-050 `/supplier/orders/:id` (SORD-02…12, SSHP-02; spec 05 §10). Header: order id, buyer company, placed date,
// total, status (D12 effective cancel, Disputed chip), the auto-cancel countdown (BR-ORD-05) and Message Buyer. The
// Actions panel follows the server's `actions` only (BR-GEN-10): Accept / Reject (OrderActionDialog, reject reason
// required; supplier.orders.decide: Owner, Manager), Request changes (an order message while
// FF_ORDER_CHANGE_REQUESTS is off, B-10), Start processing, Mark ready for shipment, Create shipment (method, carrier,
// pickup date → WF-052; D-02: no AWB), Remind buyer to confirm delivery (BR-ORD-17), a progress note (SORD-07). Below:
// items with totals (never masked, B-28), order terms, the buyer company and contact from order creation (D5 /
// T4-F6), the payment tracking record (D1; amounts masked without supplier.finance.view, BR-FIN-11), the shipment,
// documents by kind with download (SORD-02 `documents`, T4-35b) and the add form for the kinds the caller may upload
// (SORD-08 kind → key rule; `uploadableKinds` from the server: Logistics adds the shipping papers; with
// FF_ORDER_DOCUMENT_LOCKS on a "Locked" chip, and Delete / Replace behind a confirm on a document Operations unlocked,
// SORD-13 / SORD-14, BR-ORD-34), the order thread (SORD-11/12) and
// the party timeline (D8). A late accept answers 409 with `effectiveStatus: cancelled` (D12) and the page shows the
// effective cancellation. View-as sessions are read-only. M5 entry points (T5-19, unconditional since T6-00): the
// Disputes section offers "Report issue" (`actions.reportIssue`, DSP-02 window) → `/supplier/orders/:id/dispute` and
// links each of the order's disputes (SORD-02 `disputes`) to its case (`?case=`); the Payment section links to Payment
// History (WF-054) for `supplier.finance.view` holders.
import { MessageSquare } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityTimeline,
  Button,
  Card,
  DateText,
  DisputeStatusBadge,
  DocumentList,
  EmptyState,
  FormField,
  InlineAlert,
  LoadingRegion,
  MessageComposer,
  MessageThread,
  Money,
  OrderActionDialog,
  OrderDeadline,
  OrderLifecycleStepper,
  OrderLinesTable,
  OrderStatusBadge,
  PaymentStatusBadge,
  RecordId,
  SHIPMENT_METHOD_LABELS,
  ShipmentStatusBadge,
  SkeletonDetailPage,
  Textarea,
  reachedAtFromOrder,
  type MessageSendPayload,
  tapTarget,
} from "@tenzen/ui";
import { formatDate, shipToLines } from "@tenzen/shared";
import Link from "@/components/link";
import { useRecordArrival } from "@/lib/record-arrival";
import { INQUIRY_FILE_RULES } from "@/components/inquiry/inquiry-modal";
import { LoadFailure } from "@/components/supplier/states";
import { PAYMENT_LABELS } from "@/components/rfq/labels";
import {
  acceptOrder,
  addOrderDocument,
  addProgressNote,
  deleteOrderDocument,
  getOrder,
  listOrderMessages,
  markReady,
  postOrderMessage,
  rejectOrder,
  remindBuyer,
  replaceOrderDocument,
  startProcessing,
  uploadOrderDocument,
  uploadShipmentDocument,
  uploadOrderMessageFile,
  type ApiFailure,
  type OrderMessage,
  type SupplierOrder,
} from "./api";
import { CreateShipmentDialog, RequestChangesDialog } from "./order-dialogs";
import {
  LIST_PATH,
  ORDER_ACTION_TEXT,
  countryName,
  describeOrderFailure,
  orderHref,
  shipmentHref,
} from "./labels";

type Load<T> =
  { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: T };
type Notice = { tone: "success" | "warning"; title: string; body?: string } | null;
type Thread = { items: OrderMessage[]; nextCursor: string | null };

/** "30 Nov 2026, 14:20 UTC" (dates per CLAUDE.md, times in UTC as the server stores them). */
const atText = (iso: string) => `${formatDate(iso)}, ${iso.slice(11, 16)} UTC`;

const linkClass =
  "rounded-sm font-semibold text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

const BUSINESS_TYPES: Record<string, string> = {
  importer: "Importer",
  wholesaler: "Wholesaler",
  retailer: "Retailer",
  brand: "Brand",
  distributor: "Distributor",
  sourcing_agent: "Sourcing agent",
};

function Section({
  title,
  children,
  testId,
  id,
}: {
  title: string;
  children: ReactNode;
  testId: string;
  id?: string;
}) {
  return (
    <Card
      as="section"
      aria-label={title}
      className="flex min-w-0 scroll-mt-24 flex-col gap-3"
      data-testid={testId}
      {...(id ? { id } : {})}
    >
      <h2 className="t-h4 text-ink">{title}</h2>
      {children}
    </Card>
  );
}

function Fact({ term, children, testId }: { term: string; children: ReactNode; testId?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" {...(testId ? { "data-testid": testId } : {})}>
      <dt className="t-small text-ink-muted">{term}</dt>
      <dd className="t-body text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** The newest page merged with older pages already loaded (no duplicates, oldest first). */
function mergeThread(prev: Load<Thread>, m: { ok: true; data: Thread } | ApiFailure): Load<Thread> {
  if (!m.ok) return { state: "error", failure: m };
  if (prev.state !== "ready") return { state: "ready", data: m.data };
  const ids = new Set(m.data.items.map((x) => x.id));
  const firstNew = m.data.items[0]?.createdAt ?? "";
  const older = prev.data.items.filter((x) => !ids.has(x.id) && x.createdAt < firstNew);
  return {
    state: "ready",
    data: {
      items: [...older, ...m.data.items],
      nextCursor: older.length ? prev.data.nextCursor : m.data.nextCursor,
    },
  };
}

const threadMessages = (items: readonly OrderMessage[]) =>
  items.map((m) => ({
    id: m.id,
    body: m.kind === "change_request" ? `Change request: ${m.body}` : m.body,
    side: m.side,
    sender: m.sender ? { id: m.sender.id ?? null, name: m.sender.name } : null,
    isInternal: false,
    isMine: m.isMine,
    attachments: m.attachments,
    createdAt: m.createdAt,
  }));

export function SupplierOrderDetail({
  orderId,
  readOnly,
  workspaceKey,
  openShipment,
  financeHref = null,
}: {
  orderId: string;
  /** Support "view as": every write is refused, so no action is offered. */
  readOnly: boolean;
  workspaceKey: string | null;
  /** `?ship=1` from the WF-049 row action: open Create shipment once the order allows it. */
  openShipment: boolean;
  /** `/supplier/finance/payouts` when the caller holds `supplier.finance.view`, else null. */
  financeHref?: string | null;
}) {
  const router = useRouter();
  const [order, setOrder] = useState<Load<SupplierOrder>>({ state: "loading" });
  const [thread, setThread] = useState<Load<Thread>>({ state: "loading" });
  const [olderBusy, setOlderBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<null | "accept" | "reject" | "changes" | "shipment">(null);
  const [busy, setBusy] = useState<null | "start" | "ready" | "remind" | "note">(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sendKey = useRef<{ fp: string; key: string } | null>(null);
  const shipOpened = useRef(false);
  const [shipKey, setShipKey] = useState(0);
  const [changesKey, setChangesKey] = useState(0);
  const seq = useRef(0);

  const fetchOrder = useCallback(async () => {
    const n = ++seq.current;
    const r = await getOrder(orderId);
    if (n !== seq.current) return;
    setOrder(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
    // `?ship=1` from the WF-049 row action: open Create shipment once, when the server allows it.
    if (r.ok && openShipment && !shipOpened.current) {
      shipOpened.current = true;
      if (!readOnly && r.data.actions.createShipment) {
        setShipKey((k) => k + 1);
        setDialog("shipment");
      }
    }
  }, [orderId, openShipment, readOnly]);

  const fetchThread = useCallback(async () => {
    const m = await listOrderMessages(orderId);
    setThread((prev) => mergeThread(prev, m));
  }, [orderId]);

  useEffect(() => {
    let live = true;
    void Promise.all([getOrder(orderId), listOrderMessages(orderId)]).then(([r, m]) => {
      if (!live) return;
      setOrder(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
      setThread((prev) => mergeThread(prev, m));
      if (r.ok && openShipment && !shipOpened.current) {
        shipOpened.current = true;
        if (!readOnly && r.data.actions.createShipment) {
          setShipKey((k) => k + 1);
          setDialog("shipment");
        }
      }
    });
    return () => {
      live = false;
    };
  }, [orderId, openShipment, readOnly]);

  const recordTitle =
    order.state === "ready" ? `${order.data.id} · ${order.data.buyer.company.name} · Order` : null;
  useRecordArrival(headingRef, recordTitle);

  const announce = (n: NonNullable<Notice>) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };
  const reload = () => {
    void fetchOrder();
    void fetchThread();
  };

  if (order.state === "loading") {
    return (
      <LoadingRegion label="Loading the order">
        <SkeletonDetailPage />
      </LoadingRegion>
    );
  }
  if (order.state === "error") {
    if (order.failure.status === 404 || order.failure.status === 422) {
      return (
        <div data-testid="order-not-found">
          <EmptyState
            headingLevel={1}
            title="Order not found"
            description="This order doesn't exist or belongs to another company."
            action={
              <Button asChild variant="secondary">
                <Link href={LIST_PATH}>Go to Orders</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <LoadFailure
        failure={order.failure}
        onRetry={() => {
          setOrder({ state: "loading" });
          void fetchOrder();
        }}
        resource="this order"
        next={orderHref(orderId)}
        exit={{ href: LIST_PATH, label: "Go to Orders" }}
      />
    );
  }

  const o = order.data;
  const act = readOnly ? null : o.actions;
  const buyer = o.buyer;
  const contact = buyer.contact ?? null;
  const lateCancel = o.effectiveStatus === "cancelled" && o.status !== "cancelled";
  const pending = o.status === "pending_supplier_acceptance" && !lateCancel;
  const placed = o.submittedAt ?? o.createdAt;

  /** Runs a one-click action; reloads on success and on a 409 (the state moved meanwhile). */
  const run = async (
    kind: "start" | "ready" | "remind",
    call: () => Promise<{ ok: true } | ApiFailure>,
    verb: Parameters<typeof describeOrderFailure>[1],
    done: string,
  ) => {
    setBusy(kind);
    const r = await call();
    setBusy(null);
    if (!r.ok) {
      announce({
        tone: "warning",
        title: `We couldn't ${ORDER_ACTION_TEXT[verb]}`,
        body: describeOrderFailure(r, verb),
      });
      if (r.status === 409) reload();
      return;
    }
    announce({ tone: "success", title: done });
    reload();
  };

  const saveNote = async () => {
    const text = note.trim();
    if (!text) {
      setNoteError("Write the progress note first.");
      return;
    }
    setBusy("note");
    const r = await addProgressNote(o.id, text);
    setBusy(null);
    if (!r.ok) {
      setNoteError(describeOrderFailure(r, "note"));
      if (r.status === 409) reload();
      return;
    }
    setNote("");
    setNoteError(null);
    announce({
      tone: "success",
      title: "Progress note added",
      body: "The buyer sees it in the order activity.",
    });
    reload();
  };

  const send = async (p: MessageSendPayload) => {
    const body = { body: p.body, attachmentUploadIds: p.attachmentUploadIds };
    const fp = JSON.stringify(body);
    if (sendKey.current?.fp !== fp) sendKey.current = { fp, key: crypto.randomUUID() };
    const res = await postOrderMessage(o.id, body, sendKey.current.key);
    if (!res.ok) {
      if (res.status !== 0 && res.status < 500) sendKey.current = null;
      throw new Error(describeOrderFailure(res, "message"));
    }
    sendKey.current = null;
    setThread((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            data: {
              ...prev.data,
              items: prev.data.items.some((m) => m.id === res.data.message.id)
                ? prev.data.items
                : [...prev.data.items, res.data.message],
            },
          }
        : prev,
    );
  };

  const loadOlder = async () => {
    if (thread.state !== "ready" || !thread.data.nextCursor) return;
    setOlderBusy(true);
    const res = await listOrderMessages(o.id, thread.data.nextCursor);
    setOlderBusy(false);
    if (!res.ok) {
      announce({
        tone: "warning",
        title: "We couldn't load earlier messages",
        body: describeOrderFailure(res, "load"),
      });
      return;
    }
    setThread((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            data: {
              items: [
                ...res.data.items.filter((m) => !prev.data.items.some((x) => x.id === m.id)),
                ...prev.data.items,
              ],
              nextCursor: res.data.nextCursor,
            },
          }
        : prev,
    );
  };

  // UPL-01 takes `order_document` with either supplier key; SORD-08 decides per kind (T4-35b).
  const kinds = act?.uploadDocument ? (act.uploadableKinds ?? []) : [];
  const hasActions =
    !!act &&
    (act.accept ||
      act.reject ||
      act.requestChanges ||
      act.startProcessing ||
      act.markReady ||
      act.createShipment ||
      act.remindBuyer ||
      act.addProgressNote);
  // One orange primary in the panel (spec 02 orange budget): the step that moves the order on.
  const primary = act?.accept
    ? "accept"
    : act?.startProcessing
      ? "start"
      : act?.markReady
        ? "ready"
        : act?.createShipment
          ? "shipment"
          : null;
  const variant = (k: string) => (primary === k ? "primary" : "secondary");

  const composerBlocked = readOnly
    ? "You're viewing this account as support. Changes are turned off."
    : o.actions.message
      ? undefined
      : "Your role can read this order but not message the buyer. Ask your company Owner for access.";

  const payment = o.payment;
  const events = [...o.timeline].reverse();

  return (
    <div className="@container flex min-w-0 flex-col gap-6" data-testid="order-detail">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="t-h1 min-w-0 text-ink outline-none [overflow-wrap:anywhere]"
          >
            {/* t-h1: RecordId keeps the mono font at the title size (WF-050: the h1 is the order id). */}
            <RecordId id={o.id} className="t-h1" />
          </h1>
          <p className="t-body text-ink-muted [overflow-wrap:anywhere]" data-testid="order-subline">
            {buyer.company.name} · Placed <DateText value={placed} /> ·{" "}
            <Money amountMinor={o.total.amountMinor} currency={o.total.currency} />
          </p>
          <p className="flex flex-wrap items-center gap-2">
            <span data-testid="order-status">
              <OrderStatusBadge
                status={o.status}
                effectiveStatus={o.effectiveStatus}
                hasOpenDispute={o.hasOpenDispute}
              />
            </span>
            {pending && o.acceptanceDeadline ? (
              <span data-testid="order-deadline">
                <OrderDeadline kind="auto_cancel" at={o.acceptanceDeadline} viewer="supplier" />
              </span>
            ) : null}
          </p>
        </div>
        {act?.message ? (
          <Button asChild variant="outline">
            <a href="#order-messages" data-testid="order-message-buyer">
              <MessageSquare aria-hidden="true" size={16} />
              Message Buyer
            </a>
          </Button>
        ) : null}
      </header>

      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="outline-none" data-testid="order-notice">
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        </div>
      ) : null}

      {lateCancel ? (
        <div data-testid="order-late-cancel">
          <InlineAlert tone="warning" title="This order was not accepted in time">
            The acceptance deadline
            {o.acceptanceDeadline ? <> ({atText(o.acceptanceDeadline)})</> : null} has passed, so
            the order is cancelled automatically and can no longer be accepted.
          </InlineAlert>
        </div>
      ) : null}
      {o.status === "rejected" && o.rejectReason ? (
        <div data-testid="order-rejected">
          <InlineAlert tone="info" title="You rejected this order">
            Reason: {o.rejectReason}
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid min-w-0 gap-6 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {hasActions && act ? (
            <Section title="Actions" testId="order-actions-panel">
              {pending && o.acceptanceDeadline ? (
                <p className="t-body text-ink">
                  Accept or reject by {atText(o.acceptanceDeadline)}. After that the order cancels
                  automatically.
                </p>
              ) : o.status === "accepted" ? (
                <p className="t-body text-ink">
                  Start processing when production begins, then mark the order ready for shipment.
                </p>
              ) : o.status === "processing" ? (
                <p className="t-body text-ink">
                  Mark the order ready for shipment when the goods are packed.
                </p>
              ) : o.status === "ready_for_shipment" && act.createShipment ? (
                <p className="t-body text-ink">
                  {o.shipments.length
                    ? "Add another shipment if the goods travel in several consignments. The order moves on when every shipment has."
                    : "Create the shipment, then add the tracking number and events on the shipment page."}
                </p>
              ) : o.status === "delivered" && !o.delivery.confirmedAt ? (
                <p className="t-body text-ink">
                  Waiting for the buyer to confirm delivery.
                  {o.delivery.autoConfirmAt ? (
                    <>
                      {" "}
                      It confirms automatically on <DateText value={o.delivery.autoConfirmAt} />.
                    </>
                  ) : null}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {act.accept ? (
                  <Button
                    variant={variant("accept")}
                    onClick={() => setDialog("accept")}
                    data-testid="order-accept"
                  >
                    Accept Order
                  </Button>
                ) : null}
                {act.reject ? (
                  <Button
                    variant="outline"
                    onClick={() => setDialog("reject")}
                    data-testid="order-reject"
                  >
                    Reject Order
                  </Button>
                ) : null}
                {act.startProcessing ? (
                  <Button
                    variant={variant("start")}
                    loading={busy === "start"}
                    onClick={() =>
                      void run("start", () => startProcessing(o.id), "start", "Processing started")
                    }
                    data-testid="order-start-processing"
                  >
                    Start Processing
                  </Button>
                ) : null}
                {act.markReady ? (
                  <Button
                    variant={variant("ready")}
                    loading={busy === "ready"}
                    onClick={() =>
                      void run(
                        "ready",
                        () => markReady(o.id),
                        "ready",
                        "The order is ready for shipment",
                      )
                    }
                    data-testid="order-mark-ready"
                  >
                    Mark Ready for Shipment
                  </Button>
                ) : null}
                {act.createShipment ? (
                  <Button
                    variant={variant("shipment")}
                    onClick={() => {
                      setShipKey((k) => k + 1);
                      setDialog("shipment");
                    }}
                    data-testid="order-create-shipment"
                  >
                    {o.shipments.length ? "Add Another Shipment" : "Create Shipment"}
                  </Button>
                ) : null}
                {act.remindBuyer ? (
                  <Button
                    variant="secondary"
                    loading={busy === "remind"}
                    onClick={() =>
                      void run(
                        "remind",
                        () => remindBuyer(o.id),
                        "remind",
                        "We reminded the buyer to confirm delivery",
                      )
                    }
                    data-testid="order-remind-buyer"
                  >
                    Remind Buyer to Confirm
                  </Button>
                ) : null}
                {act.requestChanges ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setChangesKey((k) => k + 1);
                      setDialog("changes");
                    }}
                    data-testid="order-request-changes"
                  >
                    Request Changes
                  </Button>
                ) : null}
              </div>
              {act.addProgressNote ? (
                <form
                  className="flex flex-col gap-2 border-t border-line pt-3"
                  data-testid="order-progress-note"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveNote();
                  }}
                >
                  <FormField
                    label="Progress note"
                    hint="Share production progress with the buyer. It appears in the order activity."
                    error={noteError}
                  >
                    <Textarea
                      value={note}
                      rows={3}
                      maxLength={2000}
                      onChange={(e) => {
                        setNote(e.target.value);
                        if (noteError && e.target.value.trim()) setNoteError(null);
                      }}
                      data-testid="order-progress-note-text"
                    />
                  </FormField>
                  <Button
                    type="submit"
                    variant="secondary"
                    className="self-start"
                    loading={busy === "note"}
                    data-testid="order-progress-note-submit"
                  >
                    Add Progress Note
                  </Button>
                </form>
              ) : null}
            </Section>
          ) : null}

          <Section title="Items" testId="order-items">
            <OrderLinesTable
              label={`Items in ${o.id}`}
              currency={o.currency}
              lines={o.lines.map((l) => ({
                id: l.id,
                name: l.name,
                productId: l.product?.id ?? null,
                quantity: l.quantity,
                unit: l.unit,
                unitPriceMinor: l.unitPrice.amountMinor,
                lineTotalMinor: l.lineTotal.amountMinor,
                moq: l.moq ?? null,
                belowMoq: l.belowMoq,
              }))}
              subtotalMinor={o.subtotal.amountMinor}
              totalMinor={o.total.amountMinor}
              shippingMinor={o.shippingCost.amountMinor}
              shippingNote={o.incoterm ? `per agreed incoterm (${o.incoterm})` : undefined}
              linkComponent={Link}
            />
          </Section>

          <Section title="Order terms" testId="order-terms">
            <dl className="grid gap-3 @xl:grid-cols-2">
              <Fact term="Incoterm">{o.incoterm ?? "Not set"}</Fact>
              <Fact term="Payment terms">
                {o.paymentTermsCode
                  ? PAYMENT_LABELS[o.paymentTermsCode]
                  : (o.paymentTerms ?? "Not set")}
              </Fact>
              {o.buyerPoNumber ? <Fact term="Buyer PO">{o.buyerPoNumber}</Fact> : null}
              {o.forwarderNote ? <Fact term="Forwarder">{o.forwarderNote}</Fact> : null}
              {o.shipTo ? (
                <Fact term="Ship to">
                  {/* BR-ORD-32: an address snapshot (without label or contact here), or the RFQ destination. */}
                  {shipToLines({ ...o.shipTo, label: null, contactName: null }, countryName).join(", ")}
                </Fact>
              ) : null}
              <Fact term="Source">
                {o.source.kind === "quotation" && o.source.quotationId ? (
                  <>
                    Quotation <RecordId id={o.source.quotationId} />
                  </>
                ) : o.source.kind === "inquiry" && o.source.inquiryId ? (
                  <>
                    Inquiry{" "}
                    <Link
                      href={`/supplier/inquiries/${encodeURIComponent(o.source.inquiryId)}`}
                      className={linkClass}
                    >
                      {o.source.inquiryId}
                    </Link>
                  </>
                ) : o.source.kind === "reorder" ? (
                  "Reorder"
                ) : (
                  "Direct order"
                )}
              </Fact>
            </dl>
          </Section>

          <Section title={o.shipments.length > 1 ? `Shipments (${o.shipments.length})` : "Shipment"} testId="order-shipment">
            {o.shipments.length > 1 ? (
              // BR-SHP-12 (FF_MULTI_SHIPMENT): the order follows the least advanced shipment.
              <p className="t-small text-ink-muted" data-testid="order-shipments-rule">
                The order status follows the least advanced shipment.
              </p>
            ) : null}
            {o.shipments.length ? (
              <ul className="flex flex-col gap-3" data-testid="order-shipment-list">
                {o.shipments.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-col gap-1">
                      <Link
                        href={shipmentHref(s.id)}
                        className={`${linkClass} max-md:inline-flex max-md:min-h-11 max-md:items-center`}
                        data-testid="order-shipment-link"
                      >
                        <RecordId id={s.id} />
                      </Link>
                      <span className="t-small text-ink-muted">
                        {SHIPMENT_METHOD_LABELS[s.method]}
                        {s.carrierName ? ` · ${s.carrierName}` : ""}
                        {s.trackingNumber ? ` · ${s.trackingNumber}` : ""}
                      </span>
                    </span>
                    <ShipmentStatusBadge status={s.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="t-body text-ink-muted">
                {o.status === "ready_for_shipment"
                  ? "No shipment yet. Create it to start tracking."
                  : "The shipment is created once the order is ready for shipment."}
              </p>
            )}
          </Section>

          <Section title="Documents" testId="order-documents">
            <p className="t-small text-ink-muted" data-testid="order-document-count">
              {o.documentCount === 1
                ? "1 document on this order."
                : `${o.documentCount} documents on this order.`}{" "}
              Shipment documents are listed here too.
            </p>
            <DocumentList
              label="Order documents"
              documents={o.documents}
              showAttachment
              emptyTitle="No documents yet"
              emptyDescription={
                kinds.length
                  ? "Add the documents your role handles as a PDF up to 20 MB. A new upload of a kind becomes its next version."
                  : "Documents your team adds to this order appear here."
              }
              {...(kinds.length
                ? {
                    upload: {
                      kinds,
                      onUpload: (file, ctx) =>
                        uploadOrderDocument(file, ctx, workspaceKey).then((id) => ({ id })),
                      onAdd: async (input) => {
                        const r = await addOrderDocument(o.id, {
                          uploadId: input.uploadId,
                          kind: input.kind as (typeof kinds)[number],
                          ...(input.label ? { label: input.label } : {}),
                        });
                        if (!r.ok) {
                          if (r.status === 409) reload();
                          throw new Error(describeOrderFailure(r, "document"));
                        }
                        // SORD-02 lists the new document with its version (`current`) and the new count.
                        await fetchOrder();
                      },
                    },
                    // BR-ORD-34 (FF_ORDER_DOCUMENT_LOCKS on): Delete / Replace once on a document Operations
                    // unlocked (SORD-13 / SORD-14); the key is the one an upload of that document needs.
                    manage: {
                      canManage: (d) =>
                        d.attachedTo === "shipment"
                          ? kinds.includes("packing_list")
                          : kinds.includes(d.kind as (typeof kinds)[number]),
                      onUpload: (file, ctx, d) =>
                        (d.attachedTo === "shipment" ? uploadShipmentDocument : uploadOrderDocument)(
                          file,
                          ctx,
                          workspaceKey,
                        ).then((id) => ({ id })),
                      onDelete: async (d) => {
                        const r = await deleteOrderDocument(o.id, d.id);
                        if (!r.ok) {
                          if (r.status === 409 || r.status === 404) reload();
                          throw new Error(describeOrderFailure(r, "document_delete"));
                        }
                        await fetchOrder();
                      },
                      onReplace: async (d, uploadId) => {
                        const r = await replaceOrderDocument(o.id, d.id, uploadId);
                        if (!r.ok) {
                          if (r.status === 409 && r.reason !== "upload_in_use") reload();
                          throw new Error(describeOrderFailure(r, "document_replace"));
                        }
                        await fetchOrder();
                      },
                    },
                  }
                : {})}
            />
          </Section>

          <Section title="Messages" testId="order-messages" id="order-messages">
            <MessageThread
              label={`Conversation with ${buyer.company.name}`}
              messages={thread.state === "ready" ? threadMessages(thread.data.items) : []}
              counterpartyName={buyer.company.name}
              hasOlder={thread.state === "ready" && !!thread.data.nextCursor}
              onLoadOlder={() => void loadOlder()}
              loadingOlder={olderBusy}
              loading={thread.state === "loading"}
              error={thread.state === "error" ? describeOrderFailure(thread.failure, "load") : null}
              onRetry={() => void fetchThread()}
              emptyDescription="Messages with the buyer about this order appear here."
              maxHeight="32rem"
            />
            <div data-testid="order-composer">
              <MessageComposer
                recipientName={buyer.company.name}
                onSend={send}
                // UX-9 (T4-43): while a step action (Accept Order, Start Processing…) is the orange button, Send
                // Reply is secondary, so the page keeps one solid orange button (spec 02).
                sendVariant={primary ? "secondary" : "primary"}
                {...(o.actions.message && !readOnly
                  ? {
                      onUpload: (file: File, ctx: Parameters<typeof uploadOrderMessageFile>[1]) =>
                        uploadOrderMessageFile(file, ctx, workspaceKey).then((id) => ({ id })),
                      fileRules: INQUIRY_FILE_RULES,
                    }
                  : {})}
                {...(composerBlocked ? { disabledReason: composerBlocked } : {})}
              />
            </div>
          </Section>

          <Section title="Activity" testId="order-activity">
            <ActivityTimeline
              label="Order activity"
              events={events}
              emptyDescription="Status changes, notes and documents appear here."
            />
          </Section>
        </div>

        <aside aria-label="Order details" className="flex min-w-0 flex-col gap-6">
          <Section title="Lifecycle" testId="order-lifecycle">
            <OrderLifecycleStepper
              status={o.status}
              effectiveStatus={o.effectiveStatus}
              fromStatus={o.onHold?.fromStatus ?? null}
              reachedAt={reachedAtFromOrder({
                ...o,
                // The order has no in-transit timestamp column; like the buyer page (WF-026), read it off the timeline.
                inTransitAt: o.timeline.find((e) => e.toStatus === "in_transit")?.occurredAt ?? null,
              })}
              eta={o.shipments[0]?.newEta ?? o.shipments[0]?.eta ?? null}
              side={{
                at: o.cancelledAt ?? o.rejectedAt ?? o.onHold?.since ?? null,
                by: o.cancelledBy?.name ?? null,
                reason: o.rejectReason ?? o.cancelReason ?? o.onHold?.reason ?? null,
              }}
            />
          </Section>

          <Section title="Buyer" testId="order-buyer">
            <dl className="flex flex-col gap-3">
              <Fact term="Company" testId="order-buyer-company">
                {buyer.company.name}
              </Fact>
              {countryName(buyer.company.country) ? (
                <Fact term="Country">{countryName(buyer.company.country)}</Fact>
              ) : null}
              {buyer.company.businessType ? (
                <Fact term="Business type">
                  {BUSINESS_TYPES[buyer.company.businessType] ?? buyer.company.businessType}
                </Fact>
              ) : null}
              {buyer.company.memberSince ? (
                <Fact term="Member since">
                  <DateText value={`${buyer.company.memberSince}T00:00:00Z`} />
                </Fact>
              ) : null}
            </dl>
            {contact ? (
              <dl
                className="flex flex-col gap-3 border-t border-line pt-3"
                data-testid="order-buyer-contact"
              >
                <Fact term="Contact">{contact.name}</Fact>
                {contact.email ? (
                  <Fact term="Email">
                    <a href={`mailto:${contact.email}`} className={linkClass}>
                      {contact.email}
                    </a>
                  </Fact>
                ) : null}
                {contact.phone ? (
                  <Fact term="Phone">
                    <a href={`tel:${contact.phone}`} className={linkClass}>
                      {contact.phone}
                    </a>
                  </Fact>
                ) : null}
              </dl>
            ) : (
              <p className="t-small text-ink-muted" data-testid="order-buyer-contact-pending">
                The buyer&apos;s contact person appears once the buyer places the order.
              </p>
            )}
          </Section>

          <Section title="Payment" testId="order-payment">
            {payment ? (
              <dl className="flex flex-col gap-3">
                <Fact term="Status">
                  <PaymentStatusBadge status={payment.status} />
                </Fact>
                <Fact term="Amount" testId="order-payment-amount">
                  {payment.masked || !payment.amount ? (
                    <span
                      className="inline-flex items-center gap-1.5 text-ink-muted"
                      data-testid="order-payment-masked"
                    >
                      Hidden. Your role doesn&apos;t include finance access.
                    </span>
                  ) : (
                    <Money
                      amountMinor={payment.amount.amountMinor}
                      currency={payment.amount.currency}
                    />
                  )}
                </Fact>
                {payment.clearanceEligibleAt ? (
                  <Fact term="Clearance eligible">
                    <DateText value={payment.clearanceEligibleAt} />
                  </Fact>
                ) : null}
              </dl>
            ) : (
              <p className="t-body text-ink-muted" data-testid="order-payment-none">
                Payment tracking starts when you accept the order. Tenzen records payments; no money
                moves through this page.
              </p>
            )}
            {financeHref ? (
              <Link
                href={financeHref}
                className={`t-body self-start ${linkClass} ${tapTarget}`}
                data-testid="order-finance-link"
              >
                View payment history
              </Link>
            ) : null}
          </Section>

          {act?.reportIssue || o.disputes.length > 0 ? (
            <Section title="Disputes" testId="order-disputes">
              {o.disputes.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {o.disputes.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2">
                      <RecordId id={d.id} />
                      <DisputeStatusBadge status={d.status} />
                      <Link
                        href={`/supplier/orders/${encodeURIComponent(o.id)}/dispute?case=${encodeURIComponent(d.id)}`}
                        className={`t-body ms-auto ${linkClass} max-md:inline-flex max-md:min-h-11 max-md:items-center`}
                        data-testid="order-dispute-link"
                      >
                        View dispute<span className="sr-only"> {d.id}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="t-body text-ink-muted">
                  If something is wrong with this order, report it and Tenzen&apos;s disputes team
                  will review it.
                </p>
              )}
              {act?.reportIssue ? (
                <Button asChild variant="outline" className="self-start">
                  <Link
                    href={`/supplier/orders/${encodeURIComponent(o.id)}/dispute`}
                    data-testid="order-report-issue"
                  >
                    Report issue
                  </Link>
                </Button>
              ) : null}
            </Section>
          ) : null}
        </aside>
      </div>

      <OrderActionDialog
        open={dialog === "accept"}
        onOpenChange={(v) => setDialog(v ? "accept" : null)}
        action="accept"
        orderId={o.id}
        objectName={buyer.company.name}
        onConfirm={async () => {
          const r = await acceptOrder(o.id);
          if (!r.ok) {
            if (r.status === 409) {
              setDialog(null);
              announce({
                tone: "warning",
                title: "We couldn't accept this order",
                body: describeOrderFailure(r, "accept"),
              });
              reload();
              return;
            }
            throw new Error(describeOrderFailure(r, "accept"));
          }
          setOrder({ state: "ready", data: r.data.order });
          announce({
            tone: "success",
            title: `Order ${o.id} accepted`,
            body: "The buyer is notified. Start processing when production begins.",
          });
          void fetchThread();
        }}
      >
        <p className="t-body text-ink">
          {buyer.company.name} ·{" "}
          <Money amountMinor={o.total.amountMinor} currency={o.total.currency} />
        </p>
      </OrderActionDialog>

      <OrderActionDialog
        open={dialog === "reject"}
        onOpenChange={(v) => setDialog(v ? "reject" : null)}
        action="reject"
        orderId={o.id}
        objectName={buyer.company.name}
        onConfirm={async ({ reason }) => {
          const r = await rejectOrder(o.id, reason ?? "");
          if (!r.ok) {
            if (r.status === 409) reload();
            throw new Error(describeOrderFailure(r, "reject"));
          }
          setOrder({ state: "ready", data: r.data });
          announce({
            tone: "success",
            title: `Order ${o.id} rejected`,
            body: "The buyer is notified with your reason.",
          });
        }}
      />

      <RequestChangesDialog
        key={`changes-${changesKey}`}
        open={dialog === "changes"}
        onOpenChange={(v) => setDialog(v ? "changes" : null)}
        orderId={o.id}
        buyerName={buyer.company.name}
        onConflict={reload}
        onSent={() => {
          setDialog(null);
          announce({
            tone: "success",
            title: "Change request sent",
            body: "It's in the order messages.",
          });
          void fetchThread();
        }}
      />

      <CreateShipmentDialog
        key={`shipment-${shipKey}`}
        open={dialog === "shipment"}
        onOpenChange={(v) => setDialog(v ? "shipment" : null)}
        orderId={o.id}
        onConflict={reload}
        onCreated={(s) => {
          setDialog(null);
          router.push(shipmentHref(s.id));
        }}
      />
    </div>
  );
}
