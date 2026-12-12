"use client";
// WF-069 admin order detail `/admin/orders/:id` (spec 06 §9; AORD-02, AORD-04…08, AORD-10, AORD-11, AORD-13). The
// lifecycle tracker, parties and terms (buyer contact per CTO D5), items, shipments, payment tracking (amounts masked
// for staff without `admin.finance.amounts.view`, BR-FIN-11; order totals stay visible, BR-FIN-12), documents, the full
// activity timeline (staff-only rows tagged), the order thread read-only, flags, ops notes and the linked disputes /
// tickets (AORD-02 lists only records the caller may open; linked to `/admin/disputes/:id` and `/support/tickets/:id`
// since T5-19). Interventions (BR-ORD-08…11,
// BR-GEN-14) confirm in OrderActionDialog with a required reason: put on hold / release (admin.orders.hold: also
// Disputes), force status, extend the acceptance deadline, cancel before Processing (admin.orders.intervene). Every
// control follows the server's `actions`: Unlock documents (AORD-09, FF_ORDER_DOCUMENT_LOCKS, BR-ORD-34: a reason; the
// supplier may then delete or replace each unlocked document once) and Reassign shipment (AORD-12,
// FF_SHIPMENT_REASSIGN, BR-SHP-11: target order of the same parties + reason) are never offered while their flags are
// off (the API reports them false). With FF_MULTI_SHIPMENT (BR-SHP-12) every shipment of the order is listed.
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Flag } from "lucide-react";
import { forceStatusTargets, shipToLines, type Currency, type OrderStatus } from "@tenzen/shared";
import {
  ActivityTimeline,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  DisputeStatusBadge,
  DateText,
  DocumentList,
  ExceptionChip,
  FormField,
  InlineAlert,
  Input,
  MessageThread,
  OrderActionDialog,
  OrderDeadline,
  OrderLifecycleStepper,
  OrderLinesTable,
  OrderStatusBadge,
  PaymentStatusBadge,
  RadioGroup,
  RecordId,
  ShipmentStatusBadge,
  TicketStatusBadge,
  Textarea,
  countryName,
  documentKindLabel,
  getStatus,
  reachedAtFromOrder,
  useToast,
  type OrderAction,
} from "@tenzen/ui";
import { describeFailure, type ApiFailure } from "../common/api";
import { focusAfter } from "@/lib/focus-after";
import { DetailSkeleton, LoadFailure, PageHeader, ReasonDialog, useResource } from "../common/ui";
import {
  addFlag,
  addOrderNote,
  cancelOrder,
  clearFlag,
  extendDeadline,
  forceStatus,
  getOrder,
  holdOrder,
  reassignShipment,
  releaseHold,
  unlockDocument,
  type AdminOrder,
  type ApiResult,
  type OrderFlag,
} from "./api";
import {
  ClearFlagDialog,
  FLAG_TYPE_LABEL,
  Field,
  FlagOrderDialog,
  SignalChips,
  moneyText,
  orderHref,
  partyLine,
  shipmentHref,
} from "./shared";

const SOURCE_LABEL = {
  quotation: "Accepted quotation",
  direct: "Direct order request",
  inquiry: "Converted inquiry",
  reorder: "Reorder",
} as const;

export function OrderDetailScreen({ orderId }: { orderId: string }) {
  const { res, reload, set } = useResource(() => getOrder(orderId), [orderId]);
  if (res.state === "loading") return <DetailSkeleton label="Loading order" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this order"
        next={orderHref(orderId)}
        headingLevel={1}
        notFoundExit={{ href: "/admin/orders", label: "Back to Orders" }}
      />
    );
  }
  return (
    <OrderDetail
      o={res.data}
      onChanged={(next) => (next ? set(next) : void reload({ quiet: true }))}
    />
  );
}

function OrderDetail({
  o,
  onChanged,
}: {
  o: AdminOrder;
  onChanged: (next?: AdminOrder) => void;
}) {
  const currency = o.currency as Currency;
  const isPendingAcceptance =
    o.status === "pending_supplier_acceptance" && o.effectiveStatus === o.status;
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="order-detail"
    >
      <PageHeader
        breadcrumb={
          <Breadcrumbs
            linkComponent={Link}
            items={[{ label: "Orders", href: "/admin/orders" }, { label: o.id }]}
          />
        }
        title={o.id}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>Admin operations view</span>
            <span data-testid="order-status">
              <OrderStatusBadge
                status={o.status}
                effectiveStatus={o.effectiveStatus}
                hasOpenDispute={o.hasOpenDispute}
              />
            </span>
            <SignalChips
              signals={o.signals.filter((s) => s !== "disputed")}
              flagCount={o.flags.filter((f) => f.status === "open").length}
              empty={null}
            />
          </span>
        }
      />
      {o.onHold ? (
        <div data-testid="hold-alert">
          <InlineAlert tone="warning" title="This order is on hold">
            Held since <DateText value={o.onHold.since} /> at{" "}
            {getStatus("order", o.onHold.fromStatus).label}
            {o.onHold.reason ? `: ${o.onHold.reason}` : "."} Releasing it returns the order to that
            status.
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card
            as="section"
            aria-labelledby="parties-h"
            className="flex flex-col gap-4"
            data-testid="order-parties"
          >
            <h2 id="parties-h" className="t-h3 text-ink">
              Parties &amp; Terms
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Buyer" testId="order-buyer">
                {partyLine(o.buyerInfo.company.name, o.buyerInfo.company.country)}
                <span className="t-small block text-ink-muted">{o.buyer.id}</span>
                {o.buyerInfo.contact ? (
                  <span className="t-small block text-ink-muted">
                    {o.buyerInfo.contact.name}
                    {o.buyerInfo.contact.email ? ` · ${o.buyerInfo.contact.email}` : ""}
                    {o.buyerInfo.contact.phone ? ` · ${o.buyerInfo.contact.phone}` : ""}
                  </span>
                ) : null}
              </Field>
              <Field label="Supplier" testId="order-supplier">
                {partyLine(o.supplier.name, o.supplier.country)}
                <span className="t-small block text-ink-muted">
                  {o.supplier.id}
                  {o.supplier.status === "suspended" ? " · Suspended" : ""}
                </span>
              </Field>
              <Field label="Amount" testId="order-total">
                <span className="tabular-nums">{moneyText(o.total)}</span>
              </Field>
              <Field label="Terms">
                {[o.paymentTerms, o.incoterm].filter(Boolean).join(" · ") || "—"}
              </Field>
              <Field label="Source">
                {SOURCE_LABEL[o.source.kind]}
                {o.source.quotationId ? ` · ${o.source.quotationId}` : ""}
                {o.source.rfqId ? ` · ${o.source.rfqId}` : ""}
                {o.source.inquiryId ? ` · ${o.source.inquiryId}` : ""}
              </Field>
              <Field label="Placed">
                {o.submittedAt ? <DateText value={o.submittedAt} /> : "Not placed yet"}
              </Field>
              {o.shipTo ? (
                <Field label="Ship to">
                  {/* BR-ORD-32: an address snapshot (without label or contact here), or the RFQ destination. */}
                  {shipToLines({ ...o.shipTo, label: null, contactName: null }, countryName).join(", ")}
                </Field>
              ) : null}
              {o.buyerPoNumber ? <Field label="Buyer PO">{o.buyerPoNumber}</Field> : null}
              {isPendingAcceptance && o.acceptanceDeadline ? (
                <Field label="Acceptance deadline" testId="order-deadline">
                  <OrderDeadline
                    kind="auto_cancel"
                    at={o.acceptanceDeadline}
                    variant="inline"
                    viewer="staff"
                  />
                </Field>
              ) : null}
              {o.status === "delivered" && o.delivery.autoConfirmAt && !o.delivery.confirmedAt ? (
                <Field label="Delivery confirmation">
                  <OrderDeadline
                    kind="auto_confirm"
                    at={o.delivery.autoConfirmAt}
                    variant="inline"
                    viewer="staff"
                  />
                </Field>
              ) : null}
              {o.cancelReason ? <Field label="Cancel reason">{o.cancelReason}</Field> : null}
              {o.rejectReason ? <Field label="Reject reason">{o.rejectReason}</Field> : null}
            </dl>
          </Card>

          <Card as="section" aria-labelledby="items-h" className="flex flex-col gap-4">
            <h2 id="items-h" className="t-h3 text-ink">
              Items
            </h2>
            <OrderLinesTable
              label={`Items in ${o.id}`}
              currency={currency}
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
              shippingMinor={o.shippingCost.amountMinor}
              totalMinor={o.total.amountMinor}
            />
          </Card>

          <ShipmentsCard o={o} onChanged={onChanged} />
          <PaymentCard o={o} />

          <Card as="section" aria-labelledby="docs-h" className="flex flex-col gap-4">
            <h2 id="docs-h" className="t-h3 text-ink">
              Documents
            </h2>
            <DocumentList
              label={`Documents of ${o.id}`}
              documents={o.documents.map((d) => ({
                id: d.id,
                kind: d.kind,
                label: d.label ?? null,
                fileName: d.fileName,
                contentType: d.contentType ?? null,
                sizeBytes: d.sizeBytes ?? null,
                contentUrl: d.contentUrl,
                attachedTo: d.attachedTo,
                shipmentId: d.shipmentId ?? null,
                uploadedBy: {
                  name: d.uploadedBy.name,
                  companyName: d.uploadedBy.companyName ?? null,
                },
                uploadedAt: d.uploadedAt,
              }))}
              showAttachment
              emptyDescription="Documents the supplier or Tenzen operations add appear here."
            />
          </Card>

          <Card
            as="section"
            aria-labelledby="activity-h"
            className="flex flex-col gap-4"
            data-testid="order-activity"
          >
            <h2 id="activity-h" className="t-h3 text-ink">
              Event Log
            </h2>
            <ActivityTimeline
              label={`Activity on ${o.id}`}
              showVisibility
              events={[...o.timeline]
                .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
                .map((e) => ({
                  id: e.id,
                  kind: e.kind,
                  fromStatus: e.fromStatus ?? null,
                  toStatus: e.toStatus ?? null,
                  shipmentId: e.shipmentId ?? null,
                  shipmentStatus: e.shipmentStatus ?? null,
                  metadata: e.metadata ?? null,
                  actor: {
                    kind: e.actor.kind,
                    name: e.actor.name,
                    companyName: e.actor.companyName ?? null,
                    role: e.actor.role ?? null,
                  },
                  note: e.note ?? null,
                  visibility: e.visibility,
                  occurredAt: e.occurredAt,
                }))}
            />
          </Card>

          <Card as="section" aria-labelledby="thread-h" className="flex flex-col gap-4">
            <h2 id="thread-h" className="t-h3 text-ink">
              Order Messages
            </h2>
            <p className="t-small text-ink-muted">
              Read only. Staff never post in the order thread.
            </p>
            <MessageThread
              label={`Messages on ${o.id}`}
              counterpartyName="Participant"
              emptyTitle="No messages"
              emptyDescription="The buyer and supplier have not written on this order."
              maxHeight="28rem"
              messages={o.messages.map((m) => ({
                id: m.id,
                body: m.body,
                side: m.side,
                sender: m.sender
                  ? {
                      id: m.sender.id ?? null,
                      name: `${m.sender.name} (${m.side === "buyer" ? "Buyer" : m.side === "supplier" ? "Supplier" : "System"})`,
                    }
                  : null,
                isInternal: false,
                isMine: false,
                attachments: m.attachments.map((a) => ({
                  uploadId: a.uploadId,
                  fileName: a.fileName,
                  contentType: a.contentType ?? null,
                  sizeBytes: a.sizeBytes ?? null,
                  contentUrl: a.contentUrl,
                })),
                createdAt: m.createdAt,
              }))}
            />
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="lifecycle-h" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="lifecycle-h" className="t-h3 text-ink">
                Status Timeline
              </h2>
              <Link
                href="/admin/orders/lifecycle"
                className="t-small text-brand-orange-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
              >
                Lifecycle Map
              </Link>
            </div>
            <OrderLifecycleStepper
              status={o.status}
              effectiveStatus={o.effectiveStatus}
              fromStatus={o.onHold?.fromStatus ?? null}
              reachedAt={reachedAtFromOrder(o)}
              eta={o.shipments[0]?.newEta ?? o.shipments[0]?.eta ?? null}
              {...(o.onHold
                ? { side: { at: o.onHold.since, reason: o.onHold.reason ?? null } }
                : o.cancelledAt
                  ? {
                      side: {
                        at: o.cancelledAt,
                        by: o.cancelledBy?.name ?? null,
                        reason: o.cancelReason ?? null,
                      },
                    }
                  : o.rejectedAt
                    ? { side: { at: o.rejectedAt, reason: o.rejectReason ?? null } }
                    : {})}
            />
          </Card>
          <ActionsCard o={o} onChanged={onChanged} />
          <FlagsCard o={o} onChanged={() => onChanged()} />
          <NotesCard o={o} onChanged={() => onChanged()} />
          <Card
            as="section"
            aria-labelledby="linked-h"
            className="flex flex-col gap-3"
            data-testid="linked-records"
          >
            <h2 id="linked-h" className="t-h3 text-ink">
              Linked Disputes &amp; Tickets
            </h2>
            {o.linkedDisputes.length + o.linkedTickets.length === 0 ? (
              <p className="t-body text-ink-muted">
                No disputes or support tickets are linked to this order.
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {o.linkedDisputes.map((x) => (
                  <li key={x.id} className="t-body flex flex-wrap items-center gap-2" data-testid="linked-dispute">
                    <Link
                      href={`/admin/disputes/${encodeURIComponent(x.id)}`}
                      className="text-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      data-testid="linked-dispute-link"
                    >
                      <RecordId id={x.id} />
                    </Link>
                    <DisputeStatusBadge status={x.status} />
                  </li>
                ))}
                {o.linkedTickets.map((x) => (
                  <li key={x.id} className="t-body flex flex-wrap items-center gap-2" data-testid="linked-ticket">
                    <Link
                      href={`/support/tickets/${encodeURIComponent(x.id)}`}
                      className="text-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      data-testid="linked-ticket-link"
                    >
                      <RecordId id={x.id} />
                    </Link>
                    <TicketStatusBadge status={x.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function ShipmentsCard({ o, onChanged }: { o: AdminOrder; onChanged: (next?: AdminOrder) => void }) {
  const toast = useToast();
  const [moving, setMoving] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [targetError, setTargetError] = useState<string | null>(null);
  const closeMove = () => {
    setMoving(null);
    setTarget("");
    setTargetError(null);
  };
  return (
    <Card
      as="section"
      aria-labelledby="ship-h"
      className="flex flex-col gap-4"
      data-testid="order-shipments"
    >
      <h2 id="ship-h" className="t-h3 text-ink">
        {o.shipments.length > 1 ? `Shipments (${o.shipments.length})` : "Shipments"}
      </h2>
      {o.shipments.length > 1 ? (
        // BR-SHP-12 (FF_MULTI_SHIPMENT): the order follows the least advanced shipment.
        <p className="t-small text-ink-muted" data-testid="order-shipments-rule">
          The order status follows the least advanced shipment; delivery is confirmed once for the order.
        </p>
      ) : null}
      {o.shipments.length === 0 ? (
        <p className="t-body text-ink-muted">
          No shipment yet. The supplier creates it when the order is ready for shipment.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {o.shipments.map((s) => (
            <li key={s.id} className="flex flex-col gap-2 rounded-md border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={shipmentHref(s.id)}
                  className="t-body-strong text-brand-orange-ink underline underline-offset-2"
                  data-testid={`shipment-link-${s.id}`}
                >
                  {s.id}
                </Link>
                <ShipmentStatusBadge status={s.status} />
              </div>
              <p className="t-small text-ink-muted">
                {s.carrierName ?? "Carrier not set"}
                {s.trackingNumber ? ` · ${s.trackingNumber}` : " · No tracking number"}
                {(s.newEta ?? s.eta) ? (
                  <>
                    {" · ETA "}
                    <DateText value={`${s.newEta ?? s.eta}T00:00:00Z`} />
                  </>
                ) : null}
              </p>
              {s.delayed || s.missingTracking ? (
                <span className="flex flex-wrap gap-1">
                  {s.delayed ? <ExceptionChip signal="shipment_delayed" /> : null}
                  {s.missingTracking ? <ExceptionChip signal="missing_tracking" /> : null}
                </span>
              ) : null}
              {o.actions.reassignShipment ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => setMoving(s.id)}
                  data-testid={`reassign-${s.id}`}
                >
                  Reassign Shipment
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {o.actions.reassignShipment ? (
        <ReasonDialog
          open={moving !== null}
          onOpenChange={(v) => (v ? undefined : closeMove())}
          title={`Reassign shipment ${moving ?? ""}?`}
          description={`Moves the shipment record from ${o.id} to another order of the same buyer and supplier, to correct data. Neither order changes status; both get an entry on the staff timeline.`}
          confirmLabel="Reassign Shipment"
          reasonHint="Why the shipment belongs to the other order. Recorded in the audit log of both orders."
          testId="reassign-dialog"
          onConfirm={async (reason) => {
            const id = target.trim().toUpperCase();
            if (!/^ORD-\d{1,12}$/.test(id)) {
              setTargetError("Enter the order ID, for example ORD-24031.");
              return { ok: false, status: 422, code: "VALIDATION_FAILED", reason: null, message: "Check the target order.", issues: [], requestId: null, details: {} };
            }
            setTargetError(null);
            const r = await reassignShipment(o.id, moving!, { targetOrderId: id, reason });
            if (!r.ok) {
              const issue = r.issues.find((i) => i.path.replace(/^body\./, "") === "targetOrderId");
              if (issue) setTargetError(issue.message);
              return r;
            }
            toast.toast({ tone: "success", title: `${moving} moved to ${id}`, description: "Both orders keep their status." });
            closeMove();
            onChanged(r.data);
            return null;
          }}
        >
          <FormField
            label="Target order"
            required
            hint="Another order of the same buyer and supplier."
            error={targetError}
          >
            <Input
              value={target}
              placeholder="ORD-24031"
              autoComplete="off"
              onChange={(e) => setTarget(e.target.value)}
              data-testid="reassign-target"
            />
          </FormField>
        </ReasonDialog>
      ) : null}
    </Card>
  );
}

function PaymentCard({ o }: { o: AdminOrder }) {
  const p = o.payment;
  return (
    <Card
      as="section"
      aria-labelledby="pay-h"
      className="flex flex-col gap-4"
      data-testid="order-payment"
    >
      <h2 id="pay-h" className="t-h3 text-ink">
        Payment Clearance
      </h2>
      {!p ? (
        <p className="t-body text-ink-muted">
          No payment record yet. Tracking starts when the supplier accepts the order.
        </p>
      ) : (
        <dl className="grid gap-4 @2xl:grid-cols-2">
          <Field label="Status">
            <PaymentStatusBadge status={p.status} />
          </Field>
          <Field label="Amount" testId="payment-amount">
            {p.masked ? (
              <span className="text-ink-muted" data-testid="payment-masked">
                Hidden. Payment amounts need finance access.
              </span>
            ) : (
              <span className="tabular-nums">{moneyText(p.amount)}</span>
            )}
          </Field>
          {!p.masked && p.receivedAmount ? (
            <Field label="Received">
              <span className="tabular-nums">{moneyText(p.receivedAmount)}</span>
            </Field>
          ) : null}
          {p.clearanceEligibleAt ? (
            <Field label="Clearance eligible">
              <DateText value={p.clearanceEligibleAt} />
            </Field>
          ) : null}
          {p.clearedAt ? (
            <Field label="Cleared">
              <DateText value={p.clearedAt} />
            </Field>
          ) : null}
        </dl>
      )}
      <p className="t-small text-ink-muted">
        Payment tracking only: no money moves through Tenzen.
      </p>
    </Card>
  );
}

// ---- Interventions ---------------------------------------------------------------------------------------------------

type Intervention = Extract<
  OrderAction,
  "hold" | "release" | "force_status" | "extend_deadline" | "cancel"
>;
const SUCCESS: Record<Intervention, string> = {
  hold: "Order put on hold",
  release: "Hold released",
  force_status: "Status changed",
  extend_deadline: "Acceptance deadline extended",
  cancel: "Order cancelled",
};

function ActionsCard({ o, onChanged }: { o: AdminOrder; onChanged: (next?: AdminOrder) => void }) {
  const toast = useToast();
  const [action, setAction] = useState<Intervention | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const a = o.actions;
  // BR-ORD-34 (FF_ORDER_DOCUMENT_LOCKS): documents carry `locked` only while the flag is on. Operations unlock ONE
  // current document at a time (B-85 approved D-31).
  const lockedDocs = o.documents.filter((d) => d.locked === true && d.current);
  const lockedCount = o.documents.filter((d) => d.locked === true).length;
  const [unlockId, setUnlockId] = useState<string>("");
  const chosen = lockedDocs.find((d) => d.id === unlockId) ?? lockedDocs[0];
  const buttons: { key: Intervention; label: string; show: boolean }[] = [
    { key: "hold", label: "Put On Hold", show: a.hold },
    { key: "release", label: "Release Hold", show: a.releaseHold },
    { key: "extend_deadline", label: "Extend Deadline", show: a.extendDeadline },
    { key: "force_status", label: "Force Status Change", show: a.forceStatus },
    { key: "cancel", label: "Cancel Order", show: a.cancel },
  ];
  const visible = buttons.filter((b) => b.show);
  const none = visible.length === 0 && !a.unlockDocuments;
  const run = async (r: { reason?: string; toStatus?: OrderStatus; newDeadline?: string }) => {
    const reason = r.reason ?? "";
    let res: ApiResult<AdminOrder>;
    if (action === "hold") res = await holdOrder(o.id, { reason });
    else if (action === "release") res = await releaseHold(o.id, { reason });
    else if (action === "cancel") res = await cancelOrder(o.id, { reason });
    else if (action === "extend_deadline")
      res = await extendDeadline(o.id, { newDeadline: r.newDeadline!, reason });
    else res = await forceStatus(o.id, { toStatus: r.toStatus!, reason });
    if (!res.ok) throw new Error(describeFailure(res));
    toast.toast({ tone: "success", title: SUCCESS[action!], description: o.id });
    setAction(null);
    onChanged(res.data && typeof res.data === "object" && "id" in res.data ? res.data : undefined);
    // A11Y-03 (T4-43): the trigger may no longer be offered (Put On Hold → Release Hold); once the dialog has closed
    // and focus is lost, move it to the order's new status.
    focusAfter(() => document.querySelector<HTMLElement>('[data-testid="order-detail"] [data-testid="order-status"]'));
  };
  return (
    <Card
      as="section"
      aria-labelledby="ops-h"
      className="flex flex-col gap-4"
      data-testid="order-actions"
    >
      <h2 id="ops-h" className="t-h3 text-ink">
        Operations Actions
      </h2>
      {none ? (
        <p className="t-body text-ink-muted" data-testid="no-actions">
          No intervention is available for your role at this status.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {visible.map((b) => (
            <Button
              key={b.key}
              variant={b.key === "cancel" ? "danger" : "outline"}
              className="w-full justify-center"
              onClick={() => setAction(b.key)}
              data-testid={`action-${b.key}`}
            >
              {b.label}
            </Button>
          ))}
          {a.unlockDocuments ? (
            <Button
              variant="outline"
              className="w-full justify-center"
              onClick={() => setUnlocking(true)}
              data-testid="action-unlock_documents"
              disabled={lockedDocs.length === 0}
            >
              Unlock a Document
            </Button>
          ) : null}
        </div>
      )}
      {a.unlockDocuments && lockedCount > 0 ? (
        <p className="t-small text-ink-muted" data-testid="locked-documents">
          {lockedCount === 1 ? "1 document is locked." : `${lockedCount} documents are locked.`} The supplier can
          add newer versions but can&apos;t delete or replace a locked document.
        </p>
      ) : null}
      <ReasonDialog
        open={unlocking}
        onOpenChange={setUnlocking}
        title={`Unlock a document of ${o.id}?`}
        description="The supplier may then delete or replace this document once. It locks again when a new version is uploaded. The buyer keeps seeing every document that is not deleted."
        confirmLabel="Unlock Document"
        reasonHint="Why the supplier needs to correct a document. Recorded in the audit log and on the staff timeline."
        testId="unlock-dialog"
        onConfirm={async (reason) => {
          if (!chosen) return null;
          const r = await unlockDocument(o.id, { documentId: chosen.id, reason });
          if (!r.ok) return r;
          toast.toast({ tone: "success", title: "Document unlocked", description: chosen.fileName });
          onChanged(r.data);
          focusAfter(() => document.querySelector<HTMLElement>('[data-testid="order-detail"] [data-testid="order-status"]'));
          return null;
        }}
      >
        {lockedDocs.length > 1 ? (
          <FormField label="Document">
            <RadioGroup
              options={lockedDocs.map((d) => ({ value: d.id, label: `${documentKindLabel(d.kind, d.label)}: ${d.fileName}` }))}
              value={chosen?.id ?? ""}
              onValueChange={setUnlockId}
            />
          </FormField>
        ) : chosen ? (
          <p className="t-body text-ink" data-testid="unlock-document-name">
            {chosen.fileName}
          </p>
        ) : null}
      </ReasonDialog>
      <p className="t-small text-ink-muted">
        Every intervention needs a reason and is written to the audit log.
      </p>
      {action ? (
        <OrderActionDialog
          open
          onOpenChange={(open) => !open && setAction(null)}
          action={action}
          orderId={o.id}
          objectName={o.supplier.name}
          {...(action === "cancel"
            ? {
                consequence:
                  "The order moves to Cancelled. The buyer and the supplier see the change on the order. This can't be undone.",
              }
            : {})}
          statusOptions={forceStatusTargets(o.status)} // security L-3: no on_hold / payment_cleared / completed
          releaseTo={o.onHold?.fromStatus ?? null}
          currentDeadline={o.acceptanceDeadline ?? null}
          onConfirm={run}
        />
      ) : null}
    </Card>
  );
}

// ---- Flags (AORD-10 / AORD-13) --------------------------------------------------------------------------------------

function FlagsCard({ o, onChanged }: { o: AdminOrder; onChanged: () => void }) {
  const toast = useToast();
  const [flagOpen, setFlagOpen] = useState(false);
  const [clearing, setClearing] = useState<OrderFlag | null>(null);
  const open = o.flags.filter((f) => f.status === "open");
  const closed = o.flags.filter((f) => f.status !== "open");
  const canFlag = o.actions.addFlag;
  return (
    <Card
      as="section"
      aria-labelledby="flags-h"
      className="flex flex-col gap-4"
      data-testid="order-flags"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="flags-h" className="t-h3 text-ink">
          Flags
        </h2>
        {canFlag ? (
          <Button
            variant="outline"
            size="sm"
            iconLeft={<Flag aria-hidden="true" size={14} />}
            onClick={() => setFlagOpen(true)}
            data-testid="order-flag"
          >
            Flag
          </Button>
        ) : null}
      </div>
      {o.flags.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="flags-empty">
          No flags on this order.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {[...open, ...closed].map((f) => (
            <li
              key={f.id}
              className="flex flex-col gap-1.5 rounded-md border border-line p-3"
              data-testid="order-flag-item"
              data-flag-status={f.status}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={f.status === "open" ? "warning" : "neutral"}>
                  {f.status === "open" ? "Open" : "Cleared"}
                </Badge>
                <span className="t-body-strong text-ink">{FLAG_TYPE_LABEL[f.type]}</span>
              </div>
              <p className="t-small text-ink-muted">
                {f.source === "rule" ? "Automatic" : "Operations"}
                {f.createdBy ? ` · ${f.createdBy.name}` : ""} · <DateText value={f.createdAt} />
              </p>
              {f.note ? <p className="t-body break-words text-ink">{f.note}</p> : null}
              {f.status !== "open" && f.clearedAt ? (
                <p className="t-small text-ink-muted">
                  Cleared{f.clearedBy ? ` by ${f.clearedBy.name}` : ""} ·{" "}
                  <DateText value={f.clearedAt} />
                  {f.clearNote ? ` · ${f.clearNote}` : ""}
                </p>
              ) : null}
              {canFlag && f.status === "open" && f.source === "staff" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => setClearing(f)}
                  data-testid="order-clear-flag"
                >
                  Clear Flag
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canFlag ? (
        <FlagOrderDialog
          open={flagOpen}
          onOpenChange={setFlagOpen}
          orderId={o.id}
          onConfirm={async (type, note) => {
            const r = await addFlag(o.id, { type, note });
            if (!r.ok) return r;
            toast.toast({
              tone: "success",
              title: `${o.id} flagged`,
              description: FLAG_TYPE_LABEL[type],
            });
            onChanged();
            return null;
          }}
        />
      ) : null}
      {clearing ? (
        <ClearFlagDialog
          open
          onOpenChange={(v) => !v && setClearing(null)}
          title={`Clear the ${FLAG_TYPE_LABEL[clearing.type].toLowerCase()} flag on ${o.id}?`}
          onConfirm={async (note) => {
            const r = await clearFlag(o.id, clearing.id, note ? { note } : {});
            if (!r.ok) return r;
            toast.toast({ tone: "success", title: "Flag cleared" });
            setClearing(null);
            onChanged();
            return null;
          }}
        />
      ) : null}
    </Card>
  );
}

// ---- Ops notes (AORD-11) ------------------------------------------------------------------------------------------------

export function NotesPanel({
  notes,
  canAdd,
  onAdd,
  hint,
}: {
  notes: readonly { id: string; body: string; author: { name: string }; createdAt: string }[];
  canAdd: boolean;
  onAdd: (body: string) => Promise<ApiFailure | null>;
  hint: ReactNode;
}) {
  const toast = useToast();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const t = body.trim();
    if (!t) {
      setError("Write the note first.");
      return;
    }
    setBusy(true);
    setError(null);
    const f = await onAdd(t);
    setBusy(false);
    if (f) setError(describeFailure(f));
    else {
      setBody("");
      toast.toast({ tone: "success", title: "Note added" });
    }
  };
  return (
    <Card
      as="section"
      aria-labelledby="notes-h"
      className="flex flex-col gap-4"
      data-testid="ops-notes"
    >
      <h2 id="notes-h" className="t-h3 text-ink">
        Ops Notes
      </h2>
      <p className="t-small text-ink-muted">{hint}</p>
      {notes.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="notes-empty">
          No notes yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {notes.map((n) => (
            <li
              key={n.id}
              className="flex flex-col gap-1 rounded-md border border-line p-3"
              data-testid="ops-note"
            >
              <p className="t-body break-words whitespace-pre-line text-ink">{n.body}</p>
              <p className="t-small text-ink-muted">
                {n.author.name} · <DateText value={n.createdAt} />
              </p>
            </li>
          ))}
        </ul>
      )}
      {canAdd ? (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <FormField label="New note" error={error ?? undefined}>
            <Textarea
              value={body}
              rows={3}
              maxLength={5000}
              onChange={(e) => {
                setBody(e.target.value);
                if (error) setError(null);
              }}
              data-testid="note-body"
            />
          </FormField>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            className="self-start"
            data-testid="note-submit"
          >
            Add Note
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

function NotesCard({ o, onChanged }: { o: AdminOrder; onChanged: () => void }) {
  return (
    <NotesPanel
      notes={o.notes}
      canAdd={o.actions.addNote}
      hint="Visible to Tenzen staff only. The buyer and supplier never see these notes."
      onAdd={async (body) => {
        const r = await addOrderNote(o.id, { body });
        if (!r.ok) return r;
        onChanged();
        return null;
      }}
    />
  );
}
