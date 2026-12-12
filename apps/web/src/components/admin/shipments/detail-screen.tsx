"use client";
// WF-098 `/admin/shipments/:id` (spec 06 §10; ASHP-02…05, AORD-06). With FF_SHIPMENT_INCIDENTS off (B-32, B-33) this is
// the shipment detail, not the EXC- incident record: carrier and tracking with the status history (ShipmentTracker,
// D-02 manual tracking), the BR-SHP-02 flags, buyer (D5 contact) and supplier, delivery confirmation, payment clearance
// status (never amounts on shipment surfaces), documents and the staff-only ops notes. Every button follows the
// server's ASHP-02 `actions` (T4-35b): Nudge supplier (`nudgeSupplier`), Nudge buyer to confirm (`nudgeBuyer`), Add
// ops note, Mark delivered with 1–5 evidence files and a reason (BR-ORD-15, CTO D2) (admin.shipments.manage: Super
// Admin, Operations), and Put order on hold (`hold`: AORD-06, admin.orders.hold incl. Disputes). Set / Resolve Exception
// (ASHP-06/07; `openException` / `resolveException`) with FF_ORDER_EXCEPTION_RULES (B-84) or FF_SHIPMENT_INCIDENTS
// (B-32: the EXC- incident detail with type, severity, impact, evidence and timeline; see ./exceptions). The supplier
// and buyer conversation is the order thread on WF-069.
import Link from "next/link";
import { useRef, useState } from "react";
import {
  Breadcrumbs,
  Button,
  Card,
  DateText,
  Dialog,
  DocumentList,
  FormField,
  InlineAlert,
  OrderActionDialog,
  OrderDeadline,
  OrderStatusBadge,
  PaymentStatusBadge,
  RecordId,
  ShipmentStatusBadge,
  ShipmentTracker,
  Textarea,
  useToast,
} from "@tenzen/ui";
import { uploadFile } from "@/components/supplier/api";
import { focusAfter } from "@/lib/focus-after";
import { describeFailure } from "../common/api";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";
import { NotesPanel } from "../orders/detail-screen";
import {
  addShipmentNote,
  getShipment,
  holdOrder,
  markDelivered,
  nudge,
  type Shipment,
} from "../orders/api";
import { Field, orderHref, partyLine, shipmentHref } from "../orders/shared";
import { ShipmentExceptions } from "./list-screen";
import { ExceptionsCard, OpenExceptionDialog, ResolveExceptionDialog } from "./exceptions";
import { firstField } from "@/lib/first-field";

export function ShipmentDetailScreen({ shipmentId }: { shipmentId: string }) {
  const { res, reload, set } = useResource(() => getShipment(shipmentId), [shipmentId]);
  if (res.state === "loading") return <DetailSkeleton label="Loading shipment" />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="this shipment"
        next={shipmentHref(shipmentId)}
        headingLevel={1}
        notFoundExit={{ href: "/admin/shipments", label: "Back to Shipments" }}
      />
    );
  }
  return (
    <ShipmentDetail
      s={res.data}
      onChanged={(next) => (next ? set(next) : void reload({ quiet: true }))}
    />
  );
}

type Act = "nudge_supplier" | "nudge_buyer" | "mark_delivered" | "hold" | "open_exception" | "resolve_exception";

function ShipmentDetail({ s, onChanged }: { s: Shipment; onChanged: (next?: Shipment) => void }) {
  const toast = useToast();
  const [act, setAct] = useState<Act | null>(null);
  const a = s.actions;
  const buttons: { key: Act; label: string; show: boolean }[] = [
    { key: "nudge_supplier", label: "Nudge Supplier", show: a.nudgeSupplier },
    { key: "nudge_buyer", label: "Nudge Buyer to Confirm", show: a.nudgeBuyer },
    { key: "mark_delivered", label: "Mark Delivered", show: a.markDelivered },
    { key: "hold", label: "Put Order On Hold", show: a.hold },
    { key: "open_exception", label: "Set Exception", show: a.openException === true },
    { key: "resolve_exception", label: "Resolve Exception", show: a.resolveException === true },
  ];
  const visible = buttons.filter((b) => b.show);
  const buyerName = s.buyerInfo?.company.name ?? s.buyer?.companyName ?? null;

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="shipment-detail"
    >
      <PageHeader
        breadcrumb={
          <Breadcrumbs
            linkComponent={Link}
            items={[{ label: "Shipments", href: "/admin/shipments" }, { label: s.id }]}
          />
        }
        title={s.id}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>
              Shipment for{" "}
              <Link
                href={orderHref(s.orderId)}
                className="text-brand-orange-ink underline underline-offset-2"
                data-testid="order-link"
              >
                {s.orderId}
              </Link>
            </span>
            <span data-testid="shipment-status">
              <ShipmentStatusBadge status={s.status} />
            </span>
            <ShipmentExceptions s={s} />
          </span>
        }
      />
      {s.orderStatus === "on_hold" ? (
        <InlineAlert tone="warning" title="The order is on hold">
          Release it from the order page when the issue is resolved.
        </InlineAlert>
      ) : null}
      <div className="grid gap-6 @5xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <ShipmentTracker
            shipment={{
              id: s.id,
              orderId: s.orderId,
              status: s.status,
              method: s.method,
              carrierName: s.carrierName ?? null,
              trackingNumber: s.trackingNumber ?? null,
              trackingUrl: s.trackingUrl ?? null,
              vessel: s.vessel ?? null,
              containerNo: s.containerNo ?? null,
              origin: s.origin ?? null,
              destination: s.destination ?? null,
              eta: s.eta ?? null,
              newEta: s.newEta ?? null,
              delayed: s.delayed,
              delayReason: s.delayReason ?? null,
              delayNote: s.delayNote ?? null,
              missingTracking: s.missingTracking,
              exception: s.exception ?? null,
              deliveredAt: s.deliveredAt ?? null,
            }}
            events={[...s.events]
              .sort((x, y) => Date.parse(x.occurredAt) - Date.parse(y.occurredAt))
              .map((e) => ({
                id: e.id,
                status: e.status,
                location: e.location ?? null,
                occurredAt: e.occurredAt,
                note: e.note ?? null,
                source: e.source,
                author: e.author ?? null,
              }))}
            label={`Status history of ${s.id}`}
            headingLevel={2}
          />

          <ExceptionsCard s={s} onChanged={() => onChanged()} />

          <Card
            as="section"
            aria-labelledby="parties-h"
            className="flex flex-col gap-4"
            data-testid="shipment-parties"
          >
            <h2 id="parties-h" className="t-h3 text-ink">
              Order &amp; Parties
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Order">
                <RecordId id={s.orderId} />{" "}
                {s.orderStatus ? <OrderStatusBadge status={s.orderStatus} /> : null}
              </Field>
              <Field label="Buyer" testId="shipment-buyer">
                {buyerName
                  ? partyLine(buyerName, s.buyerInfo?.company.country ?? s.buyer?.country)
                  : "—"}
                {s.buyerInfo?.contact ? (
                  <span className="t-small block text-ink-muted">
                    {s.buyerInfo.contact.name}
                    {s.buyerInfo.contact.email ? ` · ${s.buyerInfo.contact.email}` : ""}
                    {s.buyerInfo.contact.phone ? ` · ${s.buyerInfo.contact.phone}` : ""}
                  </span>
                ) : null}
              </Field>
              <Field label="Supplier" testId="shipment-supplier">
                {s.supplier ? partyLine(s.supplier.name, s.supplier.country ?? null) : "—"}
              </Field>
              <Field label="Route">
                {s.origin || s.destination ? `${s.origin ?? "—"} → ${s.destination ?? "—"}` : "—"}
              </Field>
            </dl>
          </Card>

          <Card
            as="section"
            aria-labelledby="delivery-h"
            className="flex flex-col gap-4"
            data-testid="shipment-delivery"
          >
            <h2 id="delivery-h" className="t-h3 text-ink">
              Delivery &amp; Payment
            </h2>
            <dl className="grid gap-4 @2xl:grid-cols-2">
              <Field label="Delivered">
                {s.delivery.deliveredAt ? <DateText value={s.delivery.deliveredAt} /> : "Not yet"}
              </Field>
              <Field label="Buyer confirmation" testId="delivery-confirmation">
                {s.delivery.confirmedAt ? (
                  <>
                    Confirmed <DateText value={s.delivery.confirmedAt} />
                    {s.delivery.autoConfirmed ? " (automatically)" : ""}
                  </>
                ) : s.delivery.autoConfirmAt ? (
                  <OrderDeadline
                    kind="auto_confirm"
                    at={s.delivery.autoConfirmAt}
                    variant="inline"
                    viewer="staff"
                  />
                ) : (
                  "Not delivered yet"
                )}
              </Field>
              {s.delivery.condition ? (
                <Field label="Condition">{s.delivery.condition}</Field>
              ) : null}
              <Field label="Payment clearance">
                <PaymentStatusBadge status={s.paymentStatus ?? null} />
              </Field>
            </dl>
          </Card>

          <Card as="section" aria-labelledby="docs-h" className="flex flex-col gap-4">
            <h2 id="docs-h" className="t-h3 text-ink">
              Documents
            </h2>
            <DocumentList
              label={`Documents of ${s.id}`}
              documents={s.documents.map((d) => ({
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
            />
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Card
            as="section"
            aria-labelledby="ops-h"
            className="flex flex-col gap-4"
            data-testid="shipment-actions"
          >
            <h2 id="ops-h" className="t-h3 text-ink">
              Actions
            </h2>
            {visible.length === 0 ? (
              <p className="t-body text-ink-muted" data-testid="no-actions">
                No action is available for your role on this shipment.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {visible.map((b) => (
                  <Button
                    key={b.key}
                    variant="outline"
                    className="w-full justify-center"
                    onClick={() => setAct(b.key)}
                    data-testid={`action-${b.key}`}
                  >
                    {b.label}
                  </Button>
                ))}
              </div>
            )}
          </Card>
          <NotesPanel
            notes={s.notes ?? []}
            canAdd={a.addNote}
            hint="Visible to Tenzen staff only. The buyer and supplier never see these notes."
            onAdd={async (body) => {
              const r = await addShipmentNote(s.id, { body });
              if (!r.ok) return r;
              onChanged();
              return null;
            }}
          />
        </div>
      </div>

      {act === "nudge_supplier" || act === "nudge_buyer" ? (
        <NudgeDialog
          shipment={s}
          target={act === "nudge_supplier" ? "supplier" : "buyer"}
          onClose={() => setAct(null)}
          onDone={() => {
            toast.toast({
              tone: "success",
              title: act === "nudge_supplier" ? "Supplier nudged" : "Buyer reminded to confirm",
            });
            setAct(null);
            onChanged();
          }}
        />
      ) : null}
      {act === "mark_delivered" ? (
        <OrderActionDialog
          open
          onOpenChange={(o) => !o && setAct(null)}
          action="mark_delivered"
          orderId={s.orderId}
          objectName={`shipment ${s.id}`}
          onUploadEvidence={async (file, ctx) => ({
            id: await uploadFile(file, "delivery_evidence", ctx, null),
          })}
          onConfirm={async (r) => {
            const res = await markDelivered(s.id, {
              evidenceUploadIds: r.evidenceUploadIds ?? [],
              reason: r.reason ?? "",
            });
            if (!res.ok) throw new Error(describeFailure(res));
            toast.toast({ tone: "success", title: "Marked delivered", description: s.id });
            setAct(null);
            onChanged(res.data.shipment);
            focusStatus();
          }}
        />
      ) : null}
      {act === "open_exception" ? (
        <OpenExceptionDialog
          s={s}
          onClose={() => setAct(null)}
          onDone={(e) => {
            toast.toast({ tone: "success", title: e.id ? `Incident ${e.id} opened` : "Exception set", description: s.id });
            setAct(null);
            onChanged();
            focusStatus();
          }}
        />
      ) : null}
      {act === "resolve_exception" ? (
        <ResolveExceptionDialog
          s={s}
          onClose={() => setAct(null)}
          onDone={() => {
            toast.toast({ tone: "success", title: "Exception resolved", description: s.id });
            setAct(null);
            onChanged();
            focusStatus();
          }}
        />
      ) : null}
      {act === "hold" ? (
        <OrderActionDialog
          open
          onOpenChange={(o) => !o && setAct(null)}
          action="hold"
          orderId={s.orderId}
          {...(buyerName ? { objectName: buyerName } : {})}
          onConfirm={async (r) => {
            const res = await holdOrder(s.orderId, { reason: r.reason ?? "" });
            if (!res.ok) throw new Error(describeFailure(res));
            toast.toast({ tone: "success", title: "Order put on hold", description: s.orderId });
            setAct(null);
            onChanged();
            focusStatus();
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * A11Y-03 (T4-43): after Mark Delivered or Put Order On Hold the trigger is no longer offered, so focus would fall to
 * <body>; once the dialog has closed, move it to the shipment's status.
 */
function focusStatus() {
  focusAfter(() => document.querySelector<HTMLElement>('[data-testid="shipment-detail"] [data-testid="shipment-status"]'));
}

function NudgeDialog({
  shipment,
  target,
  onClose,
  onDone,
}: {
  shipment: Shipment;
  target: "supplier" | "buyer";
  onClose: () => void;
  onDone: () => void;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await nudge(shipment.id, {
      target,
      ...(message.trim() ? { message: message.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) setError(describeFailure(r));
    else onDone();
  };
  const formRef = useRef<HTMLFormElement>(null);
  const who =
    target === "supplier"
      ? (shipment.supplier?.name ?? "the supplier")
      : (shipment.buyer?.companyName ?? "the buyer");
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      initialFocus={() => firstField(formRef.current)}
      title={
        target === "supplier"
          ? `Nudge the supplier on ${shipment.id}?`
          : `Remind the buyer to confirm ${shipment.orderId}?`
      }
      description={
        target === "supplier"
          ? `${who} gets a notification asking for a shipment update.`
          : `${who} gets a notification asking them to confirm delivery.`
      }
      size="sm"
      mobileSheet="auto"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Go Back
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => void submit()}
            data-testid="nudge-confirm"
          >
            {target === "supplier" ? "Nudge Supplier" : "Send Reminder"}
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        noValidate
        className="flex flex-col gap-4"
        data-testid="nudge-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormField
          label="Message"
          optional
          hint="Added to the notification. Up to 1,000 characters."
        >
          <Textarea
            value={message}
            rows={3}
            maxLength={1000}
            onChange={(e) => setMessage(e.target.value)}
          />
        </FormField>
        {error ? (
          <p role="alert" className="t-body text-error-strong" data-testid="nudge-error">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
