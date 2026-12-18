"use client";
import { ExternalLink, PackageCheck, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityTimeline,
  Breadcrumbs,
  Button,
  Card,
  DateText,
  DeliveryConfirmDialog,
  DisputeStatusBadge,
  DocumentList,
  EmptyState,
  ExceptionChip,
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
  DELIVERY_CONDITIONS,
  ShipmentStatusBadge,
  SkeletonDetailPage,
  Tabs,
  VerificationBadge,
  reachedAtFromOrder,
  useToast,
  type DocumentItem,
  type MessageSendPayload,
  type ThreadMessage,
} from "@tenzen/ui";
import { INQUIRY_FILE_RULES } from "@/components/inquiry/inquiry-modal";
import { productPath, supplierPath } from "@/components/buyer/inquiries/labels";
import { focusAfter } from "@/lib/focus-after";
import Link from "@/components/link";
import { shipToLines } from "@tenzen/shared";
import { LoadFailure } from "@/components/supplier/states";
import {
  cancelOrder,
  confirmDelivery,
  getOrder,
  listOrderDocuments,
  listOrderMessages,
  reorder,
  sendOrderMessage,
  uploadDeliveryPhoto,
  uploadOrderMessageFile,
  type ApiFailure,
  type BuyerOrder,
  type OrderDocumentList,
  type OrderMessage,
  type OrderMessagePage,
} from "./api";
import { countryName, dayInstant, describeOrderActionFailure, PAYMENT_TERMS_LABELS } from "./labels";
import { SupplierReviewCard } from "./supplier-review-card";

type Loaded<T> = { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: T };
type Notice = { tone: "success" | "error" | "info"; title: string; body?: string } | null;

const linkClass =
  "rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

const toThread = (m: OrderMessage): ThreadMessage => ({
  id: m.id,
  body: m.body,
  side: m.side,
  sender: m.sender ? { name: m.sender.companyName ? `${m.sender.name}, ${m.sender.companyName}` : m.sender.name } : null,
  isInternal: false,
  isMine: m.isMine,
  attachments: m.attachments,
  createdAt: m.createdAt,
});

const toDocument = (d: OrderDocumentList["items"][number]): DocumentItem => ({
  id: d.id,
  kind: d.kind,
  label: d.label ?? null,
  fileName: d.fileName,
  contentType: d.contentType ?? null,
  sizeBytes: d.sizeBytes ?? null,
  contentUrl: d.contentUrl,
  attachedTo: d.attachedTo,
  shipmentId: d.shipmentId ?? null,
  uploadedBy: { name: d.uploadedBy.name, companyName: d.uploadedBy.companyName ?? null },
  uploadedAt: d.uploadedAt,
});

/**
 * WF-026 `/buyer/orders/:id` (ORD-06; spec 04 §11) with the WF-095 confirm-delivery view (ORD-08). Header with status
 * (D12 late-cancel text, Disputed chip), items with subtotal / shipping / total in the order currency, shipment summary
 * with a link to tracking, the payment tracking row (CTO D1: status read-only, no bank details; with instalment rows —
 * B-13 approved D-31, FF_PAYMENT_INSTALMENTS, ORD-06 `instalments` — one line per row, e.g. Advance (30%) / Balance
 * (70%), with its amount, status and received date), the
 * 10-step lifecycle, the party timeline (D8), documents with "Download all" (ORD-11/12) and the order thread with
 * attachments (ORD-09/10, BR-ORD-22). Actions follow the API's `actions` (BR-GEN-10): cancel with reason (Draft /
 * Pending), confirm delivery (In Transit / Delivered, owner and manager), reorder (Completed), and "Report a problem"
 * (`actions.reportProblem`, DSP-01 window, T5-19) → `/buyer/orders/:id/dispute`. The order's disputes (ORD-06
 * `disputes`) link to their case (`?case=`), and the payment card links to Invoices & Payments (WF-028) for callers
 * with `buyer.finance.view`; both are M5 entry points (T5-19, unconditional since T6-00). "Rate this supplier"
 * (ORD-14, BR-ORD-26) on a Completed order while FF_SUPPLIER_REVIEWS is on, then the stored review. Not built: Request
 * Return / Refund (D-06), Download PO. Impersonation is read-only.
 */
export function OrderDetail({
  orderId,
  readOnly,
  workspaceKey,
  invoicesHref = null,
}: {
  orderId: string;
  readOnly: boolean;
  workspaceKey: string | null;
  /** `/buyer/invoices` when the caller holds `buyer.finance.view`, else null. */
  invoicesHref?: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [order, setOrder] = useState<Loaded<BuyerOrder>>({ state: "loading" });
  const [docs, setDocs] = useState<Loaded<OrderDocumentList>>({ state: "loading" });
  const [thread, setThread] = useState<Loaded<OrderMessagePage>>({ state: "loading" });
  const [olderBusy, setOlderBusy] = useState(false);
  const [tab, setTab] = useState("activity");
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<"cancel" | "confirm" | null>(null);
  const [reorderBusy, setReorderBusy] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const deliveryHeading = useRef<HTMLHeadingElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const actionKey = useRef<{ action: string; key: string } | null>(null);
  const sendKey = useRef<{ fp: string; key: string } | null>(null);
  const seq = useRef(0);

  const keyFor = (action: string) => {
    if (actionKey.current?.action !== action) actionKey.current = { action, key: crypto.randomUUID() };
    return actionKey.current.key;
  };

  const fetchOrder = useCallback(async () => {
    const n = ++seq.current;
    const [o, d] = await Promise.all([getOrder(orderId), listOrderDocuments(orderId)]);
    if (n !== seq.current) return;
    setOrder(o.ok ? { state: "ready", data: o.data } : { state: "error", failure: o });
    setDocs(d.ok ? { state: "ready", data: d.data } : { state: "error", failure: d });
  }, [orderId]);
  const loadOrder = (quiet: boolean) => {
    if (!quiet) setOrder({ state: "loading" });
    return fetchOrder();
  };

  const fetchThread = useCallback(async () => {
    const r = await listOrderMessages(orderId);
    setThread(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
  }, [orderId]);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (!live) return;
      void fetchOrder();
      void fetchThread();
    });
    return () => {
      live = false;
    };
  }, [fetchOrder, fetchThread]);

  // WF-027 "Confirm delivery" links here with #delivery: bring the delivery section into view once it renders.
  const ready = order.state === "ready";
  useEffect(() => {
    if (!ready || typeof window === "undefined") return;
    // A11Y-02 (T4-43): a client navigation here (a row, the confirmation's View Order) leaves focus on <body>; move
    // it to the order heading. focusAfter does nothing while focus is on a live control.
    if (window.location.hash !== "#delivery") {
      focusAfter(() => titleRef.current);
      return;
    }
    const h = deliveryHeading.current;
    if (h) {
      h.scrollIntoView({ block: "start" });
      h.focus({ preventScroll: true });
    }
  }, [ready]);

  const show = (n: Notice) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };

  if (order.state === "loading") {
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="order-loading">
        {/* A11Y-01 (T4-43): a labelled status region, so the load is announced. */}
        <LoadingRegion label="Loading the order">
          <SkeletonDetailPage />
        </LoadingRegion>
      </div>
    );
  }
  if (order.state === "error") {
    if (order.failure.status === 404) {
      return (
        <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="order-not-found">
          <EmptyState
            headingLevel={1}
            title="Order not found"
            description="This order doesn't exist or belongs to another company."
            action={
              <Button asChild variant="secondary">
                <Link href="/buyer/orders">Go to Orders</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)">
        <LoadFailure
          failure={order.failure}
          onRetry={() => void loadOrder(false)}
          resource="this order"
          next={`/buyer/orders/${orderId}`}
          exit={{ href: "/buyer/orders", label: "Go to Orders" }}
        />
      </div>
    );
  }

  const o = order.data;
  const act = readOnly
    ? { cancel: false, confirmDelivery: false, reorder: false, message: false, submit: false, reportProblem: false, review: false }
    : o.actions;
  const lateCancel = o.effectiveStatus === "cancelled" && o.status !== "cancelled";
  // BR-SHP-12: with several shipments, Track Shipment opens the first one still on its way.
  const shipment = o.shipments.find((s) => s.status !== "delivered") ?? o.shipments[0] ?? null;
  const showDelivery = ["in_transit", "delivered"].includes(o.status) || !!o.delivery.confirmedAt;
  const lastDelivered = [...o.timeline]
    .reverse()
    .find((e) => e.toStatus === "delivered" || e.shipmentStatus === "delivered");
  const shipmentDocs =
    docs.state === "ready" ? docs.data.items.filter((d) => d.attachedTo === "shipment").map(toDocument) : [];
  const supplierHref = supplierPath(o.supplier);
  const sideInfo =
    o.status === "cancelled"
      ? { at: o.cancelledAt ?? null, by: o.cancelledBy?.name ?? null, reason: o.cancelReason ?? null }
      : o.status === "rejected"
        ? { at: o.rejectedAt ?? null, by: o.supplier.name, reason: o.rejectReason ?? null }
        : o.status === "on_hold" && o.onHold
          ? { at: o.onHold.since, by: "Tenzen Operations", reason: o.onHold.reason ?? null }
          : undefined;
  const firstItem = o.lines[0]?.name ?? null;
  const summary = `${o.supplier.name}${firstItem ? ` · ${firstItem}` : ""}${
    o.lines.length > 1 ? ` + ${o.lines.length - 1} more` : ""
  }`;

  const doCancel = async (reason: string) => {
    const r = await cancelOrder(o.id, reason, keyFor(`cancel:${reason}`));
    if (!r.ok) {
      if (r.status === 409) void loadOrder(true);
      throw new Error(describeOrderActionFailure(r, "We couldn't cancel the order. Try again."));
    }
    actionKey.current = null;
    setOrder({ state: "ready", data: r.data });
    show({ tone: "success", title: `Order ${o.id} cancelled`, body: "The supplier sees the cancellation on the order." });
  };

  const doConfirm = async (res: { condition: "good" | "damaged" | "short"; photoUploadId?: string; note?: string }) => {
    const body = {
      condition: res.condition,
      ...(res.photoUploadId ? { photoUploadId: res.photoUploadId } : {}),
      ...(res.note ? { note: res.note } : {}),
    };
    const r = await confirmDelivery(o.id, body, keyFor(`confirm:${JSON.stringify(body)}`));
    if (!r.ok) {
      if (r.status === 409) void loadOrder(true);
      throw new Error(describeOrderActionFailure(r, "We couldn't confirm the delivery. Try again."));
    }
    actionKey.current = null;
    setOrder({ state: "ready", data: r.data.order });
    void loadOrder(true);
    show({
      tone: "success",
      title: "Delivery confirmed",
      body: "Payment clearance becomes eligible 3 days after confirmation. The supplier has been notified.",
    });
  };

  const doReorder = async () => {
    setReorderBusy(true);
    const r = await reorder(o.id, keyFor("reorder"));
    setReorderBusy(false);
    if (!r.ok) {
      show({ tone: "error", title: "We couldn't reorder", body: describeOrderActionFailure(r, "Try again.") });
      return;
    }
    actionKey.current = null;
    const skipped = r.data.skippedLines.length;
    toast({
      tone: "success",
      title: `Draft ${r.data.order.id} created`,
      description: skipped
        ? `${skipped} item${skipped === 1 ? " is" : "s are"} no longer available and ${skipped === 1 ? "was" : "were"} left out.`
        : "Review the items and place the order when you're ready.",
    });
    router.push(`/buyer/orders/${r.data.order.id}`);
  };

  const send = async (p: MessageSendPayload) => {
    const body = {
      body: p.body,
      ...(p.attachmentUploadIds.length ? { attachmentUploadIds: p.attachmentUploadIds } : {}),
    };
    const fp = JSON.stringify(body);
    if (sendKey.current?.fp !== fp) sendKey.current = { fp, key: crypto.randomUUID() };
    const r = await sendOrderMessage(o.id, body, sendKey.current.key);
    if (!r.ok) throw new Error(describeOrderActionFailure(r, "We couldn't send the message. Try again."));
    sendKey.current = null;
    setThread((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            data: {
              ...prev.data,
              items: prev.data.items.some((m) => m.id === r.data.message.id)
                ? prev.data.items
                : [...prev.data.items, r.data.message],
            },
          }
        : { state: "ready", data: { items: [r.data.message], nextCursor: null } },
    );
  };

  const loadOlder = async () => {
    if (thread.state !== "ready" || !thread.data.nextCursor) return;
    setOlderBusy(true);
    const r = await listOrderMessages(o.id, thread.data.nextCursor);
    setOlderBusy(false);
    if (!r.ok) return;
    setThread((prev) =>
      prev.state === "ready"
        ? { state: "ready", data: { items: [...r.data.items, ...prev.data.items], nextCursor: r.data.nextCursor } }
        : prev,
    );
  };

  const composerBlocked = readOnly
    ? "You're viewing as this user, which is read-only."
    : o.status === "draft"
      ? "Messages open once the order is placed and the supplier can see it."
      : !act.message
        ? "Your role can read this conversation but not reply. Ask your company Owner for access."
        : undefined;

  const headerActions = (
    <div className="flex flex-wrap gap-2" data-testid="order-actions">
      {act.reorder ? (
        <Button variant="primary" onClick={() => void doReorder()} disabled={reorderBusy} data-testid="order-reorder">
          {reorderBusy ? "Reordering…" : "Reorder"}
        </Button>
      ) : null}
      {shipment ? (
        <Button asChild variant="outline">
          <Link href={`/buyer/shipments/${shipment.id}`} data-testid="order-track">
            <Truck aria-hidden="true" size={16} />
            Track Shipment
          </Link>
        </Button>
      ) : null}
      {o.status === "draft" && act.submit ? (
        <Button asChild variant="outline">
          <Link href="/buyer/orders/new" data-testid="order-checkout">
            Continue to Checkout
          </Link>
        </Button>
      ) : null}
      {act.reportProblem ? (
        <Button asChild variant="outline">
          <Link href={`/buyer/orders/${encodeURIComponent(o.id)}/dispute`} data-testid="order-report-problem">
            Report a problem
          </Link>
        </Button>
      ) : null}
      {act.cancel ? (
        <Button variant="outline" onClick={() => setDialog("cancel")} data-testid="order-cancel">
          Cancel Order
        </Button>
      ) : null}
    </div>
  );

  const docCount = docs.state === "ready" ? docs.data.documentCount : o.documentCount;
  const messageCount = thread.state === "ready" ? thread.data.items.length : null;

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="order-detail">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/buyer" },
          { label: "Orders", href: "/buyer/orders" },
          { label: o.id },
        ]}
      />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 ref={titleRef} tabIndex={-1} className="t-h1 min-w-0 text-ink outline-none">
              Order <RecordId id={o.id} className="t-h1" />
            </h1>
            <span data-testid="order-status">
              <OrderStatusBadge status={o.status} effectiveStatus={o.effectiveStatus} hasOpenDispute={o.hasOpenDispute} />
            </span>
          </div>
          <p className="t-body text-ink-muted" data-testid="order-subline">
            {o.supplier.name}
            {o.submittedAt ? (
              <>
                {" · Placed "}
                <DateText value={o.submittedAt} />
              </>
            ) : (
              <>
                {" · Created "}
                <DateText value={o.createdAt} />
              </>
            )}
            {" · "}
            <Money amountMinor={o.total.amountMinor} currency={o.total.currency} />
          </p>
        </div>
        {headerActions}
      </header>

      <div ref={noticeRef} tabIndex={-1} className="outline-none" aria-live="polite" data-testid="order-notice">
        {notice ? (
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        ) : null}
      </div>

      {lateCancel ? (
        <InlineAlert tone="info" title="Not accepted in time">
          The supplier didn&apos;t accept this order within 5 days, so it counts as cancelled.
        </InlineAlert>
      ) : o.status === "pending_supplier_acceptance" && o.acceptanceDeadline ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="order-acceptance-deadline">
          <span className="t-body text-ink-muted">Waiting for {o.supplier.name} to accept.</span>
          <OrderDeadline kind="auto_cancel" at={o.acceptanceDeadline} viewer="buyer" />
        </div>
      ) : null}
      {o.status === "cancelled" && o.cancelReason ? (
        <InlineAlert tone="info" title="This order was cancelled">
          {o.cancelReason}
        </InlineAlert>
      ) : null}
      {o.status === "rejected" ? (
        <InlineAlert tone="warning" title={`${o.supplier.name} rejected this order`}>
          {o.rejectReason ?? "No reason was given."}
        </InlineAlert>
      ) : null}
      {o.status === "on_hold" ? (
        <InlineAlert tone="warning" title="Tenzen Operations put this order on hold">
          {o.onHold?.reason ?? "We'll update the order when the hold is released."}
        </InlineAlert>
      ) : null}
      {o.status === "draft" ? (
        <InlineAlert tone="info" title="This order is a Draft">
          The supplier can&apos;t see it yet. Review the items, ship-to address and terms at checkout, then place it.
        </InlineAlert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-3" data-testid="order-items">
            <h2 className="t-h2 text-ink">Items</h2>
            <OrderLinesTable
              label={`Items in order ${o.id}`}
              currency={o.currency}
              lines={o.lines.map((l) => ({
                id: l.id,
                name: l.name,
                productId: l.product?.id ?? null,
                href: l.product?.public && l.product.slug ? productPath({ slug: l.product.slug, id: l.product.id }) : null,
                quantity: l.quantity,
                unit: l.unit,
                unitPriceMinor: l.unitPrice.amountMinor,
                lineTotalMinor: l.lineTotal.amountMinor,
                moq: l.moq ?? null,
                belowMoq: l.belowMoq,
              }))}
              showTotals
              subtotalMinor={o.subtotal.amountMinor}
              shippingMinor={o.shippingCost.amountMinor}
              shippingNote={o.incoterm ? `Per the agreed incoterm (${o.incoterm})` : "Per the agreed incoterm"}
              totalMinor={o.total.amountMinor}
              linkComponent={Link}
            />
          </Card>

          {o.shipments.length ? (
            <Card className="flex flex-col gap-3" data-testid="order-shipment">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="t-h2 text-ink">
                  {o.shipments.length > 1 ? `Shipping (${o.shipments.length} shipments)` : "Shipping"}
                </h2>
                {o.shipments.length === 1 ? (
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/buyer/shipments/${o.shipments[0]!.id}`}>View tracking</Link>
                  </Button>
                ) : null}
              </div>
              {o.shipments.length > 1 ? (
                // BR-SHP-12 (FF_MULTI_SHIPMENT): the goods travel in several shipments; the order follows the least
                // advanced one, and the delivery is confirmed once for the whole order.
                <p className="t-small text-ink-muted" data-testid="order-shipments-rule">
                  Your goods travel in {o.shipments.length} shipments. The order is shipped once every shipment has
                  left and delivered once every shipment has arrived. You confirm the delivery once for the whole
                  order.
                </p>
              ) : null}
              <ul className="m-0 flex list-none flex-col gap-4 p-0">
                {o.shipments.map((s) => (
                  <li
                    key={s.id}
                    className={o.shipments.length > 1 ? "flex flex-col gap-3 rounded-md border border-line p-3" : "flex flex-col gap-3"}
                    data-testid="order-shipment-item"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <RecordId id={s.id} />
                      <ShipmentStatusBadge status={s.status} />
                      {s.delayed ? <ExceptionChip signal="shipment_delayed" /> : null}
                      {s.missingTracking ? <ExceptionChip signal="missing_tracking" /> : null}
                      {o.shipments.length > 1 ? (
                        <Link href={`/buyer/shipments/${s.id}`} className={`t-small ms-auto max-md:inline-flex max-md:min-h-11 max-md:items-center ${linkClass}`}>
                          View tracking<span className="sr-only"> for {s.id}</span>
                        </Link>
                      ) : null}
                    </div>
                    <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
                      <Fact label="Method">{SHIPMENT_METHOD_LABELS[s.method]}</Fact>
                      <Fact label="Carrier">{s.carrierName ?? "Not added yet"}</Fact>
                      <Fact label="Tracking number">
                        {s.trackingNumber ? (
                          <span className="flex flex-col gap-0.5">
                            <span className="t-mono-id [overflow-wrap:anywhere]">{s.trackingNumber}</span>
                            {s.trackingUrl ? (
                              <a href={s.trackingUrl} target="_blank" rel="noopener noreferrer" className={`t-small inline-flex items-center gap-1 ${linkClass}`}>
                                Track on carrier site
                                <ExternalLink aria-hidden="true" size={12} />
                                <span className="sr-only">(opens in a new tab)</span>
                              </a>
                            ) : null}
                          </span>
                        ) : (
                          "Not added yet"
                        )}
                      </Fact>
                      {s.status === "delivered" && o.shipments.length === 1 && o.deliveredAt ? (
                        // Once the goods have arrived the ETA is history: show when they were delivered instead.
                        <Fact label="Delivered">
                          <DateText value={o.deliveredAt} />
                        </Fact>
                      ) : (
                        <Fact label={s.newEta ? "New ETA" : "ETA"}>
                          {s.newEta ?? s.eta ? <DateText value={dayInstant((s.newEta ?? s.eta) as string)} /> : "Not set"}
                        </Fact>
                      )}
                    </dl>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {showDelivery ? (
            <Card className="flex flex-col gap-4" data-testid="delivery-confirmation">
              <h2 id="delivery" ref={deliveryHeading} tabIndex={-1} className="t-h2 scroll-mt-24 text-ink outline-none">
                Delivery
              </h2>
              {o.delivery.confirmedAt ? (
                <div className="flex flex-col gap-3" data-testid="delivery-confirmed">
                  <InlineAlert tone="success" title="Delivery confirmed">
                    {o.delivery.autoConfirmed
                      ? "Confirmed automatically 7 days after delivery."
                      : `Confirmed by ${o.delivery.confirmedBy?.name ?? "your team"}.`}{" "}
                    Payment clearance becomes eligible 3 days after confirmation.
                  </InlineAlert>
                  <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
                    <Fact label="Confirmed on">
                      <DateText value={o.delivery.confirmedAt} />
                    </Fact>
                    <Fact label="Condition">
                      <span data-testid="delivery-condition">
                        {o.delivery.condition ? DELIVERY_CONDITIONS[o.delivery.condition].label : "Not recorded"}
                      </span>
                    </Fact>
                    {o.delivery.note ? <Fact label="Note">{o.delivery.note}</Fact> : null}
                    {o.delivery.photo ? (
                      <Fact label="Photo">
                        <a href={o.delivery.photo.contentUrl} className={linkClass}>
                          {o.delivery.photo.fileName}
                        </a>
                      </Fact>
                    ) : null}
                  </dl>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <p className="t-body text-ink">
                    {o.status === "delivered"
                      ? "The shipment was marked delivered. Check the goods, then confirm the delivery and their condition."
                      : "The shipment is on its way. Confirm the delivery once the goods have arrived."}
                  </p>
                  {o.delivery.autoConfirmAt ? (
                    <div className="flex flex-wrap items-center gap-2" data-testid="delivery-auto-confirm">
                      {/* UX-6 (T4-43): the shared deadline sentence, which says "confirms automatically (due …)"
                          once the date has passed instead of a past date in the future tense. */}
                      <OrderDeadline kind="auto_confirm" at={o.delivery.autoConfirmAt} viewer="buyer" variant="inline" />
                      <OrderDeadline kind="auto_confirm" at={o.delivery.autoConfirmAt} viewer="buyer" />
                    </div>
                  ) : null}
                  <section aria-labelledby="pod-h" className="flex flex-col gap-2" data-testid="proof-of-delivery">
                    <h3 id="pod-h" className="t-h3 text-ink">
                      {/* UX-13 (T4-43): delivery evidence only exists once the order is Delivered. */}
                      {o.status === "delivered" ? "Proof of delivery" : "Shipment documents"}
                    </h3>
                    {o.deliveredAt ? (
                      <p className="t-body text-ink">
                        Marked delivered on <DateText value={o.deliveredAt} />
                        {lastDelivered ? ` by ${lastDelivered.actor.companyName ?? lastDelivered.actor.name}` : ""}.
                      </p>
                    ) : null}
                    <DocumentList
                      label="Shipment documents"
                      documents={shipmentDocs}
                      {...(docs.state === "loading" ? { loading: true } : {})}
                      {...(docs.state === "error"
                        ? { error: describeOrderActionFailure(docs.failure, "We couldn't load the documents."), onRetry: () => void loadOrder(true) }
                        : {})}
                      emptyTitle="No shipment documents yet"
                      emptyDescription="Documents the supplier adds to the shipment, such as the bill of lading or airway bill, appear here."
                    />
                  </section>
                  {act.confirmDelivery ? (
                    <div>
                      <Button variant="primary" onClick={() => setDialog("confirm")} data-testid="order-confirm-delivery">
                        <PackageCheck aria-hidden="true" size={16} />
                        Confirm Delivery
                      </Button>
                    </div>
                  ) : (
                    <p className="t-small text-ink-muted" data-testid="delivery-confirm-not-allowed">
                      {readOnly
                        ? "You're viewing as this user, which is read-only."
                        : "Only your company's Owner or a Manager can confirm the delivery."}
                    </p>
                  )}
                </div>
              )}
            </Card>
          ) : null}

          {/* WF-026 review (ORD-14, BR-ORD-26, FF_SUPPLIER_REVIEWS): form while `actions.review`, then the stored review. */}
          <SupplierReviewCard
            orderId={o.id}
            supplierName={o.supplier.name}
            review={o.review}
            canReview={act.review}
            onReviewed={(review) => {
              if (review) {
                setOrder({
                  state: "ready",
                  data: { ...o, review, actions: { ...o.actions, review: false } },
                });
                show({ tone: "success", title: "Review submitted", body: `Thank you. Your rating of ${o.supplier.name} is saved.` });
              }
              void loadOrder(true);
            }}
          />

          <Card className="flex flex-col gap-3" data-testid="order-tabs">
            <Tabs
              label="Order records"
              value={tab}
              onValueChange={setTab}
              items={[
                {
                  value: "activity",
                  label: "Activity",
                  content: (
                    <ActivityTimeline
                      label={`Activity on order ${o.id}`}
                      events={[...o.timeline].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))}
                      emptyTitle="No activity yet"
                      emptyDescription="Status changes, shipment updates and documents on this order appear here."
                    />
                  ),
                },
                {
                  value: "documents",
                  label: `Documents (${docCount})`,
                  content: (
                    <div data-testid="order-documents">
                      <DocumentList
                        label={`Documents of order ${o.id}`}
                        documents={docs.state === "ready" ? docs.data.items.map(toDocument) : []}
                        archiveUrl={docs.state === "ready" && docs.data.documentCount > 0 ? (docs.data.archiveUrl ?? null) : null}
                        showAttachment
                        {...(docs.state === "loading" ? { loading: true } : {})}
                        {...(docs.state === "error"
                          ? { error: describeOrderActionFailure(docs.failure, "We couldn't load the documents."), onRetry: () => void loadOrder(true) }
                          : {})}
                        emptyTitle="No documents yet"
                        emptyDescription="The supplier adds the proforma invoice, commercial invoice, packing list and shipping documents here."
                      />
                    </div>
                  ),
                },
                {
                  value: "messages",
                  label: messageCount ? `Messages (${messageCount})` : "Messages",
                  content: (
                    <div className="flex flex-col gap-4" data-testid="order-messages">
                      <MessageThread
                        key={o.id}
                        label={`Conversation with ${o.supplier.name} about ${o.id}`}
                        messages={thread.state === "ready" ? thread.data.items.map(toThread) : []}
                        counterpartyName={o.supplier.name}
                        hasOlder={thread.state === "ready" && !!thread.data.nextCursor}
                        onLoadOlder={() => void loadOlder()}
                        loadingOlder={olderBusy}
                        error={thread.state === "error" ? describeOrderActionFailure(thread.failure, "We couldn't load the messages.") : null}
                        {...(thread.state === "error" && thread.failure.requestId ? { errorRef: thread.failure.requestId } : {})}
                        onRetry={() => {
                          setThread({ state: "loading" });
                          void fetchThread();
                        }}
                        maxHeight="32rem"
                      />
                      <div data-testid="order-composer">
                        <MessageComposer
                          recipientName={o.supplier.name}
                          onSend={send}
                          onUpload={async (file, ctx) => ({ id: await uploadOrderMessageFile(file, ctx, workspaceKey) })}
                          fileRules={INQUIRY_FILE_RULES}
                          maxAttachments={10}
                          {...(composerBlocked ? { disabledReason: composerBlocked } : {})}
                        />
                      </div>
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        </div>

        <aside aria-label="Order summary" className="flex min-w-0 flex-col gap-6 lg:row-start-1 lg:col-start-2">
          <Card className="flex flex-col gap-3" data-testid="order-lifecycle">
            <h2 className="t-h3 text-ink">Order lifecycle</h2>
            <OrderLifecycleStepper
              status={o.status}
              effectiveStatus={o.effectiveStatus}
              fromStatus={o.onHold?.fromStatus ?? null}
              reachedAt={reachedAtFromOrder({
                createdAt: o.createdAt,
                submittedAt: o.submittedAt ?? null,
                acceptedAt: o.acceptedAt ?? null,
                processingStartedAt: o.processingStartedAt ?? null,
                readyAt: o.readyAt ?? null,
                shippedAt: o.shippedAt ?? null,
                inTransitAt: o.timeline.find((e) => e.toStatus === "in_transit")?.occurredAt ?? null,
                deliveredAt: o.deliveredAt ?? null,
                completedAt: o.completedAt ?? null,
              })}
              {...(sideInfo ? { side: sideInfo } : {})}
              eta={shipment ? (shipment.newEta ?? shipment.eta ?? null) : null}
            />
          </Card>

          <Card className="flex flex-col gap-3" data-testid="order-payment">
            <h2 className="t-h3 text-ink">Payment tracking</h2>
            <dl className="m-0 flex flex-col gap-3">
              <Fact label="Terms">
                {o.paymentTermsCode ? (PAYMENT_TERMS_LABELS[o.paymentTermsCode] ?? o.paymentTerms) : (o.paymentTerms ?? "Not set")}
              </Fact>
              <Fact label="Status">
                <span data-testid="order-payment-status">
                  {o.payment ? (
                    <PaymentStatusBadge status={o.payment.status} />
                  ) : (
                    <span className="t-body text-ink-muted">Starts when the supplier accepts the order</span>
                  )}
                </span>
              </Fact>
              {o.instalments && o.instalments.length > 0 ? (
                <Fact label="Instalments">
                  <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="order-instalments">
                    {o.instalments.map((p, i) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="order-instalment">
                        <span className="t-body-strong text-ink">{p.label ?? `Instalment ${i + 1}`}</span>
                        <span className="t-body text-ink">
                          {p.amount ? <Money amountMinor={p.amount.amountMinor} currency={p.amount.currency} /> : "—"}
                        </span>
                        <PaymentStatusBadge status={p.status} />
                        {p.receivedAt ? (
                          <span className="t-small text-ink-muted">
                            Received <DateText value={p.receivedAt} />
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Fact>
              ) : o.payment?.amount ? (
                <Fact label="Amount">
                  <Money amountMinor={o.payment.amount.amountMinor} currency={o.payment.amount.currency} />
                </Fact>
              ) : null}
              {o.payment?.clearanceEligibleAt ? (
                <Fact label="Clearance eligible">
                  <DateText value={o.payment.clearanceEligibleAt} />
                </Fact>
              ) : null}
            </dl>
            <p className="t-small text-ink-muted">
              Payment clearance becomes eligible 3 days after you confirm delivery. An open dispute holds clearance.
            </p>
            {invoicesHref ? (
              <Link href={invoicesHref} className={`t-body self-start ${linkClass}`} data-testid="order-invoices-link">
                View invoices &amp; payments
              </Link>
            ) : null}
          </Card>

          {o.disputes.length > 0 ? (
            <Card as="section" aria-labelledby="order-disputes-h" className="flex flex-col gap-3" data-testid="order-disputes">
              <h2 id="order-disputes-h" className="t-h3 text-ink">
                Disputes
              </h2>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {o.disputes.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2">
                    <RecordId id={d.id} />
                    <DisputeStatusBadge status={d.status} />
                    <Link
                      href={`/buyer/orders/${encodeURIComponent(o.id)}/dispute?case=${encodeURIComponent(d.id)}`}
                      className={`t-body ms-auto ${linkClass} max-md:inline-flex max-md:min-h-11 max-md:items-center`}
                      data-testid="order-dispute-link"
                    >
                      View dispute<span className="sr-only"> {d.id}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card className="flex flex-col gap-3" data-testid="order-supplier">
            <h2 className="t-h3 text-ink">Supplier</h2>
            <div className="flex flex-col gap-1">
              <Link href={supplierHref} className={`t-body-strong ${linkClass} max-md:inline-flex max-md:min-h-11 max-md:items-center`}>
                {o.supplier.name}
              </Link>
              <span className="flex flex-wrap items-center gap-2">
                <RecordId id={o.supplier.id} />
                <VerificationBadge level={o.supplier.verificationLevel} />
              </span>
              {o.supplier.country ? <span className="t-small text-ink-muted">{countryName(o.supplier.country)}</span> : null}
            </div>
            {o.status !== "draft" ? (
              <Button variant="ghost" size="sm" className="self-start" onClick={() => setTab("messages")} data-testid="order-message-supplier">
                Message Supplier
              </Button>
            ) : null}
          </Card>

          <Card className="flex flex-col gap-3" data-testid="order-terms">
            <h2 className="t-h3 text-ink">Shipping terms</h2>
            <dl className="m-0 flex flex-col gap-3">
              <Fact label="Incoterm">{o.incoterm ?? "Not set"}</Fact>
              {o.buyerPoNumber ? <Fact label="Your PO number">{o.buyerPoNumber}</Fact> : null}
              {o.forwarderNote ? <Fact label="Forwarder">{o.forwarderNote}</Fact> : null}
              <Fact label="Ship to">
                {o.shipTo ? (
                  <address className="not-italic" data-testid="order-ship-to">
                    {/* BR-ORD-32: an address snapshot, or the RFQ destination (port and country). */}
                    {shipToLines(o.shipTo, countryName).map((line, i) => (
                      <span key={i} className={i === 0 && o.shipTo?.label ? "block t-body-strong" : "block"}>
                        {line}
                      </span>
                    ))}
                  </address>
                ) : (
                  "Not set"
                )}
              </Fact>
            </dl>
          </Card>
        </aside>
      </div>

      <OrderActionDialog
        open={dialog === "cancel"}
        onOpenChange={(v) => setDialog(v ? "cancel" : null)}
        action="cancel"
        orderId={o.id}
        objectName={o.supplier.name}
        consequence="The order stops here and the supplier can no longer accept it. This can't be undone."
        onConfirm={async (r) => doCancel(r.reason ?? "")}
      />
      <DeliveryConfirmDialog
        open={dialog === "confirm"}
        onOpenChange={(v) => setDialog(v ? "confirm" : null)}
        orderId={o.id}
        summary={summary}
        onUploadPhoto={async (file, ctx) => ({ id: await uploadDeliveryPhoto(file, ctx, workspaceKey) })}
        onConfirm={doConfirm}
      />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body m-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
