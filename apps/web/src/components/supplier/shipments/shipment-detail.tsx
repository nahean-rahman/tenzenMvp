"use client";
// WF-052 `/supplier/shipments/:id` (SSHP-03; spec 05 §11 detail; D-02 manual tracking). Shows the shipment with its
// carrier link and tracking timeline (ShipmentTracker), the order and buyer (D5), delivery confirmation and payment
// clearance status, and shipment documents (SSHP-07, PDF ≤ 20 MB; no "Certificate of Origin — Required", B-84; no AWB
// or labels, D-02). Writers (supplier.shipments.write and the server's `actions`) get: Mark shipped (SSHP-05 Picked Up,
// CTO D4), the shipment details form (SSHP-04: carrier from CARR-01 or free text, tracking number, dates, route;
// ADR-005 `version`, 409 → ConflictBanner), Add tracking event (SSHP-05 with the resulting order status, BR-ORD-13,
// CTO D2) and Report delay (SSHP-06, BR-SHP-03). Unsaved edits are guarded on links, reload and browser Back (T4-15).
import { useEffect, useMemo, useRef, useState } from "react";
import type { OrderStatus } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  ConflictBanner,
  DateText,
  DatePicker,
  DocumentList,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  OrderStatusBadge,
  PaymentStatusBadge,
  RecordId,
  ShipmentEventFields,
  ShipmentStatusBadge,
  ShipmentTracker,
  SkeletonDetailPage,
  UnsavedChangesDialog,
  getStatus,
  useUnsavedChangesGuard,
  validateShipmentEvent,
  type ShipmentEventDraft,
} from "@tenzen/ui";
import Link from "@/components/link";
import { LoadFailure, useResource } from "@/components/supplier/states";
import {
  addShipmentDocument,
  addShipmentEvent,
  describeFailure,
  getShipment,
  updateShipment,
  uploadFile,
  type ApiFailure,
  type Shipment,
} from "./api";
import {
  LIST_PATH,
  MARK_SHIPPED_STATUS,
  OTHER_CARRIER,
  countryLabel,
  dayValue,
  detailHref,
  eventOccurredAt,
  latestMinute,
  orderHref,
  resultingOrderStatus,
  trackingError,
  utcTime,
  utcToday,
} from "./labels";
import {
  CarrierFields,
  Fact,
  MarkShippedDialog,
  ReportDelayDialog,
  useCarriers,
} from "./shipment-dialogs";

/** SSHP-07 kinds (pi / inspection belong on the order, SORD-08). */
const SHIPMENT_DOC_KINDS = ["bl", "awb", "packing_list", "coo", "ci", "other"] as const;

type Notice = { tone: "success" | "warning"; text: string } | null;

export function ShipmentDetailScreen({
  shipmentId,
  canWrite,
  readOnly,
  workspaceKey,
}: {
  shipmentId: string;
  canWrite: boolean;
  readOnly: boolean;
  workspaceKey: string | null;
}) {
  const { res, reload, set } = useResource(() => getShipment(shipmentId));
  const [notice, setNotice] = useState<Notice>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [shipOpen, setShipOpen] = useState(false);
  const [delayOpen, setDelayOpen] = useState(false);
  const [detailsDirty, setDetailsDirty] = useState(false);
  const [eventDirty, setEventDirty] = useState(false);
  const { dialogProps } = useUnsavedChangesGuard(detailsDirty || eventDirty);

  const announce = (n: Notice) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };

  const crumbs = (
    <Breadcrumbs
      items={[
        { label: "Dashboard", href: "/supplier" },
        { label: "Shipping", href: LIST_PATH },
        { label: shipmentId },
      ]}
    />
  );

  if (res.state === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
        {crumbs}
        <LoadingRegion label="Loading the shipment">
          <SkeletonDetailPage />
        </LoadingRegion>
      </div>
    );
  }
  if (res.state === "error") {
    const f = res.failure;
    return (
      <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
        {crumbs}
        {f.status === 404 || f.status === 422 ? (
          <div data-testid="shipment-not-found">
            <EmptyState
              headingLevel={1}
              title="Shipment not found"
              description="This shipment doesn't exist or belongs to another company."
              action={
                <Button asChild variant="secondary">
                  <Link href={LIST_PATH}>Go to Shipping</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <LoadFailure
            failure={f}
            onRetry={() => void reload()}
            resource="this shipment"
            next={detailHref(shipmentId)}
            exit={{ href: LIST_PATH, label: "Go to Shipping" }}
          />
        )}
      </div>
    );
  }

  const s = res.data;
  const act = readOnly || !canWrite ? null : s.actions;
  const next = act?.nextStatuses ?? [];
  const canShip = next.includes(MARK_SHIPPED_STATUS);
  const latestAt = s.events.at(-1)?.occurredAt ?? null;
  const buyer = s.buyerInfo;
  const d = s.delivery;

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="shipment-detail"
    >
      {crumbs}
      <header className="flex min-w-0 flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="t-h1 text-ink">
            Shipment <RecordId id={s.id} className="t-h1" />
          </h1>
          <p className="t-body flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
            <span>
              Order{" "}
              <Link
                href={orderHref(s.orderId)}
                className="rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink"
              >
                <RecordId id={s.orderId} />
              </Link>
            </span>
            {s.buyer ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="[overflow-wrap:anywhere]">{s.buyer.companyName}</span>
              </>
            ) : null}
          </p>
          <div className="flex flex-wrap items-center gap-2" data-testid="shipment-statuses">
            <span className="t-small text-ink-muted">Shipment</span>
            <ShipmentStatusBadge status={s.status} data-testid="shipment-status" />
            {s.orderStatus ? (
              <>
                <span className="t-small text-ink-muted">Order</span>
                <OrderStatusBadge status={s.orderStatus} data-testid="order-status" />
              </>
            ) : null}
          </div>
        </div>
        {act && (canShip || act.reportDelay) ? (
          <div className="flex flex-wrap gap-2" data-testid="shipment-header-actions">
            {act.reportDelay ? (
              <Button variant="outline" onClick={() => setDelayOpen(true)}>
                Report Delay
              </Button>
            ) : null}
            {canShip ? (
              <Button variant="primary" onClick={() => setShipOpen(true)}>
                Mark Shipped
              </Button>
            ) : null}
          </div>
        ) : null}
      </header>

      {readOnly ? (
        <InlineAlert tone="info">
          You are viewing as this company. Changes are turned off.
        </InlineAlert>
      ) : !canWrite ? (
        <InlineAlert tone="info" title="View only">
          Your role can view shipments. Owners, Managers and Logistics members update them.
        </InlineAlert>
      ) : null}

      {notice ? (
        <div ref={noticeRef} tabIndex={-1} className="outline-none" data-testid="shipment-notice">
          <InlineAlert tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.text}
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <ShipmentTracker shipment={s} events={s.events} />
          </Card>
          {act?.addEvent ? (
            <AddEventCard
              key={`${s.id}:${s.events.length}`}
              shipment={s}
              latestAt={latestAt}
              // UX-9 (T4-43): Mark Shipped in the header is the page's one orange button while it is offered.
              secondary={canShip}
              onDirty={setEventDirty}
              onRecorded={(shipment, orderStatus, orderId) => {
                set({ ...shipment, orderStatus });
                announce({
                  tone: "success",
                  text: `Event recorded: ${getStatus("shipment", shipment.status).label}. Order ${orderId} is ${getStatus("order", orderStatus).label}.`,
                });
              }}
            />
          ) : null}
          <Card>
            <section aria-labelledby="shp-docs-h" className="flex flex-col gap-4">
              <h2 id="shp-docs-h" className="t-h3 text-ink">
                Shipping documents
              </h2>
              <DocumentList
                label="Shipping documents"
                documents={s.documents}
                emptyTitle="No shipping documents yet"
                emptyDescription="Add the Bill of Lading, air waybill, packing list, certificate of origin or commercial invoice when you have them. None is required to mark the shipment shipped."
                {...(act?.uploadDocument
                  ? {
                      upload: {
                        kinds: SHIPMENT_DOC_KINDS,
                        onUpload: async (file, ctx) => ({
                          id: await uploadFile(file, "shipment_document", ctx, workspaceKey),
                        }),
                        onAdd: async (input) => {
                          const r = await addShipmentDocument(s.id, input);
                          if (!r.ok) throw new Error(describeFailure(r, "add the document"));
                          await reload({ quiet: true });
                        },
                      },
                    }
                  : {})}
              />
            </section>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          {act?.update ? (
            <DetailsForm
              key={`${s.id}:${s.version}`}
              shipment={s}
              onDirty={setDetailsDirty}
              onSaved={(saved) => {
                set(saved);
                announce({ tone: "success", text: "Shipment details saved." });
              }}
              onReload={async () => {
                await reload({ quiet: true });
              }}
            />
          ) : (
            <Card>
              <section
                aria-labelledby="shp-facts-h"
                className="flex flex-col gap-3"
                id="shipment-details"
              >
                <h2 id="shp-facts-h" className="t-h3 text-ink">
                  Shipment details
                </h2>
                <dl className="m-0 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Fact label="Pickup date">
                    {s.pickupDate ? <DateText value={dayValue(s.pickupDate)} /> : "—"}
                  </Fact>
                  <Fact label="Departure (ETD)">
                    {s.etd ? <DateText value={dayValue(s.etd)} /> : "—"}
                  </Fact>
                  <Fact label="Dispatched">
                    {s.shippedAt ? <DateText value={s.shippedAt} /> : "—"}
                  </Fact>
                  <Fact label="Container">{s.containerNo ?? "—"}</Fact>
                </dl>
              </section>
            </Card>
          )}

          <Card>
            <section
              aria-labelledby="shp-delivery-h"
              className="flex flex-col gap-3"
              data-testid="shipment-delivery"
            >
              <h2 id="shp-delivery-h" className="t-h3 text-ink">
                Delivery and clearance
              </h2>
              <dl className="m-0 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <Fact label="Delivered">
                  {d.deliveredAt ? <DateText value={d.deliveredAt} /> : "Not yet"}
                </Fact>
                <Fact label="Buyer confirmation">
                  {d.confirmedAt ? (
                    <>
                      Confirmed <DateText value={d.confirmedAt} />
                      {d.autoConfirmed ? " (automatically)" : ""}
                    </>
                  ) : d.autoConfirmAt ? (
                    <>
                      Awaiting; confirms automatically <DateText value={d.autoConfirmAt} />
                    </>
                  ) : (
                    "Not yet"
                  )}
                </Fact>
                <Fact label="Payment clearance">
                  <PaymentStatusBadge status={s.paymentStatus ?? null} />
                </Fact>
              </dl>
            </section>
          </Card>

          {buyer ? (
            <Card>
              <section aria-labelledby="shp-buyer-h" className="flex flex-col gap-3">
                <h2 id="shp-buyer-h" className="t-h3 text-ink">
                  Buyer
                </h2>
                <dl className="m-0 grid grid-cols-1 gap-3">
                  <Fact label="Company">
                    {buyer.company.name}
                    {buyer.company.country ? (
                      <span className="t-small block text-ink-muted">
                        {countryLabel(buyer.company.country)}
                      </span>
                    ) : null}
                  </Fact>
                  {buyer.contact ? (
                    <Fact label="Contact">
                      {buyer.contact.name}
                      {buyer.contact.email ? (
                        <span className="t-small block text-ink-muted">{buyer.contact.email}</span>
                      ) : null}
                      {buyer.contact.phone ? (
                        <span className="t-small block text-ink-muted">{buyer.contact.phone}</span>
                      ) : null}
                    </Fact>
                  ) : null}
                </dl>
              </section>
            </Card>
          ) : null}
        </div>
      </div>

      {canShip ? (
        <MarkShippedDialog
          open={shipOpen}
          onOpenChange={setShipOpen}
          shipmentId={s.id}
          orderId={s.orderId}
          latestEventAt={latestAt}
          workspaceKey={workspaceKey}
          onShipped={(r, docNote) => {
            void reload({ quiet: true });
            announce(
              docNote
                ? { tone: "warning", text: `${r.shipment.id} was marked shipped. ${docNote}` }
                : {
                    tone: "success",
                    text: `${r.shipment.id} was marked shipped. Order ${r.order.id} is now Shipped.`,
                  },
            );
          }}
        />
      ) : null}
      {act?.reportDelay ? (
        <ReportDelayDialog
          open={delayOpen}
          onOpenChange={setDelayOpen}
          shipmentId={s.id}
          onReported={(saved) => {
            set(saved);
            announce({
              tone: "success",
              text: "Delay reported. The buyer and Tenzen operations were told.",
            });
          }}
        />
      ) : null}
      <UnsavedChangesDialog {...dialogProps} formName="Shipment update" />
    </div>
  );
}

/* ---------------------------------------------------------------- Add event */
function AddEventCard({
  shipment,
  latestAt,
  secondary,
  onDirty,
  onRecorded,
}: {
  shipment: Shipment;
  latestAt: string | null;
  secondary: boolean;
  onDirty: (dirty: boolean) => void;
  onRecorded: (s: Shipment, orderStatus: OrderStatus, orderId: string) => void;
}) {
  // The clock is read when the form mounts (the defaults) and again on submit; render stays pure.
  const [now, setNow] = useState(() => Date.now());
  const [d, setD] = useState<ShipmentEventDraft>(() => ({
    status: "",
    date: utcToday(now),
    time: utcTime(now),
    location: "",
    note: "",
  }));
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const dirty = !!d.status || !!d.location.trim() || !!d.note.trim();
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  const errors = validateShipmentEvent(d, { now, latestAt: latestMinute(latestAt) });
  const options = shipment.actions.nextStatuses ?? [];

  const submit = async () => {
    const at = Date.now();
    setNow(at);
    setAttempted(true);
    setError(null);
    if (
      Object.keys(validateShipmentEvent(d, { now: at, latestAt: latestMinute(latestAt) })).length
    ) {
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    setBusy(true);
    const r = await addShipmentEvent(shipment.id, {
      status: d.status,
      occurredAt: eventOccurredAt(d.date, d.time, latestAt, at),
      ...(d.location.trim() ? { location: d.location.trim() } : {}),
      ...(d.note.trim() ? { note: d.note.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok)
      return setError(
        r.status === 409
          ? "This shipment's status changed meanwhile. Reload the page to see the latest events."
          : describeFailure(r, "record the event"),
      );
    onDirty(false);
    onRecorded(r.data.shipment, r.data.order.status, r.data.order.id);
  };

  return (
    <Card>
      <form
        ref={form}
        noValidate
        aria-labelledby="shp-event-h"
        className="flex flex-col gap-4"
        data-testid="add-event-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div>
          <h2 id="shp-event-h" className="t-h3 text-ink">
            Add tracking event
          </h2>
          <p className="t-small mt-1 text-ink-muted">
            Record each step as it happens. The buyer sees every event; the order follows the
            shipment.
          </p>
        </div>
        <ShipmentEventFields
          value={d}
          onChange={setD}
          statusOptions={options}
          errors={errors}
          showAllErrors={attempted}
          resultingOrderStatus={(st) => resultingOrderStatus(st, shipment.orderStatus)}
          maxDate={utcToday(now)}
          disabled={busy}
        />
        {error ? (
          <p role="alert" className="t-body text-error-strong" data-testid="add-event-error">
            {error}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant={secondary ? "secondary" : "primary"} loading={busy} data-testid="add-event-submit">
            Add Event
          </Button>
        </div>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------ Details form */
interface DetailsDraft {
  carrier: string;
  otherName: string;
  trackingNumber: string;
  pickupDate: string;
  etd: string;
  eta: string;
  origin: string;
  destination: string;
  containerNo: string;
  vessel: string;
}

function draftOf(s: Shipment): DetailsDraft {
  return {
    carrier: s.carrierId ?? (s.carrierName ? OTHER_CARRIER : ""),
    otherName: s.carrierId ? "" : (s.carrierName ?? ""),
    trackingNumber: s.trackingNumber ?? "",
    pickupDate: s.pickupDate ?? "",
    etd: s.etd ?? "",
    eta: s.eta ?? "",
    origin: s.origin ?? "",
    destination: s.destination ?? "",
    containerNo: s.containerNo ?? "",
    vessel: s.vessel ?? "",
  };
}

const nul = (v: string) => (v.trim() ? v.trim() : null);

/** The SSHP-04 body: only the fields that changed (omitted keep their value, null clears). */
function changesOf(a: DetailsDraft, b: DetailsDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (
    a.carrier !== b.carrier ||
    (b.carrier === OTHER_CARRIER && a.otherName.trim() !== b.otherName.trim())
  ) {
    if (b.carrier === OTHER_CARRIER) {
      out.carrierId = null;
      out.carrier = b.otherName.trim();
    } else if (b.carrier) {
      out.carrierId = b.carrier;
      out.carrier = null;
    }
  }
  for (const k of [
    "trackingNumber",
    "etd",
    "eta",
    "origin",
    "destination",
    "containerNo",
    "vessel",
  ] as const) {
    if (a[k].trim() !== b[k].trim()) out[k] = nul(b[k]);
  }
  if (a.pickupDate !== b.pickupDate && b.pickupDate) out.pickupDate = b.pickupDate;
  return out;
}

function DetailsForm({
  shipment,
  onDirty,
  onSaved,
  onReload,
}: {
  shipment: Shipment;
  onDirty: (dirty: boolean) => void;
  onSaved: (s: Shipment) => void;
  onReload: () => Promise<void>;
}) {
  const { carriers, failed } = useCarriers();
  const initial = useMemo(() => draftOf(shipment), [shipment]);
  const [d, setD] = useState<DetailsDraft>(initial);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [reloading, setReloading] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const banner = useRef<HTMLDivElement>(null);
  const changes = changesOf(initial, d);
  const dirty = Object.keys(changes).length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  const errors: Partial<Record<keyof DetailsDraft, string>> = {};
  const t = trackingError(d.trackingNumber);
  if (t) errors.trackingNumber = t;
  if (d.carrier === OTHER_CARRIER && !d.otherName.trim())
    errors.otherName = "Type the carrier's name.";
  if (!d.pickupDate && initial.pickupDate) errors.pickupDate = "Add the pickup date.";
  if (d.eta && d.etd && d.eta < d.etd)
    errors.eta = "The arrival date can't be before the departure date.";
  const show = (k: keyof DetailsDraft) => (attempted ? errors[k] : undefined);
  const stale = failure?.status === 409 && failure.reason === "stale_version";

  const submit = async () => {
    setAttempted(true);
    setFailure(null);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() =>
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    if (!dirty) return;
    setBusy(true);
    const r = await updateShipment(shipment.id, { version: shipment.version, ...changes } as never);
    setBusy(false);
    if (!r.ok) {
      setFailure(r);
      requestAnimationFrame(() => banner.current?.focus());
      return;
    }
    onDirty(false);
    onSaved(r.data);
  };

  return (
    <Card>
      <form
        ref={form}
        id="shipment-details"
        noValidate
        aria-labelledby="shp-details-h"
        className="flex flex-col gap-4"
        data-testid="shipment-details-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div>
          <h2 id="shp-details-h" className="t-h3 text-ink">
            Shipment details
          </h2>
          <p className="t-small mt-1 text-ink-muted">
            Tracking is entered by hand (no live carrier feed in V1). The buyer gets the
            carrier&apos;s tracking link when the carrier is on the list.
          </p>
        </div>
        {failure ? (
          <div ref={stale ? undefined : banner} tabIndex={-1} className="outline-none">
            {stale ? (
              <ConflictBanner
                ref={banner}
                resource="this shipment"
                reloading={reloading}
                onReload={async () => {
                  setReloading(true);
                  onDirty(false);
                  await onReload();
                  setReloading(false);
                }}
              />
            ) : (
              <InlineAlert tone="error" title="Your changes weren't saved">
                {failure.status === 409
                  ? "This shipment can't be changed any more. Reload the page to see its current status."
                  : describeFailure(failure)}
              </InlineAlert>
            )}
          </div>
        ) : null}
        <CarrierFields
          carriers={carriers}
          failed={failed}
          method={shipment.method}
          value={d.carrier}
          otherName={d.otherName}
          onChange={(c) => setD({ ...d, carrier: c.value, otherName: c.otherName })}
          otherError={show("otherName")}
          disabled={busy}
        />
        <FormField
          label="Tracking number"
          optional
          hint={
            shipment.missingTracking
              ? "Missing: the buyer and Tenzen operations see this shipment as Missing Tracking."
              : undefined
          }
          error={show("trackingNumber")}
        >
          <Input
            value={d.trackingNumber}
            maxLength={64}
            onChange={(e) => setD({ ...d, trackingNumber: e.target.value })}
            disabled={busy}
            data-testid="tracking-number"
            {...(show("trackingNumber") ? { "aria-invalid": true } : {})}
          />
        </FormField>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <FormField label="Pickup date" required error={show("pickupDate")}>
            <DatePicker
              value={d.pickupDate}
              onValueChange={(v) => setD({ ...d, pickupDate: v })}
              disabled={busy}
              {...(show("pickupDate") ? { invalid: true } : {})}
            />
          </FormField>
          <FormField label="Departure (ETD)" optional>
            <DatePicker
              value={d.etd}
              onValueChange={(v) => setD({ ...d, etd: v })}
              disabled={busy}
            />
          </FormField>
          <FormField
            label="Estimated arrival (ETA)"
            optional
            hint={
              shipment.delayed && shipment.newEta
                ? "A reported delay's new ETA is what the buyer sees."
                : undefined
            }
            error={show("eta")}
          >
            <DatePicker
              value={d.eta}
              onValueChange={(v) => setD({ ...d, eta: v })}
              disabled={busy}
              data-testid="eta"
              {...(show("eta") ? { invalid: true } : {})}
            />
          </FormField>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          <FormField label="Origin" optional>
            <Input
              value={d.origin}
              maxLength={200}
              onChange={(e) => setD({ ...d, origin: e.target.value })}
              disabled={busy}
            />
          </FormField>
          <FormField label="Destination" optional>
            <Input
              value={d.destination}
              maxLength={200}
              onChange={(e) => setD({ ...d, destination: e.target.value })}
              disabled={busy}
            />
          </FormField>
          <FormField label="Container number" optional>
            <Input
              value={d.containerNo}
              maxLength={64}
              onChange={(e) => setD({ ...d, containerNo: e.target.value })}
              disabled={busy}
            />
          </FormField>
          <FormField label="Vessel" optional>
            <Input
              value={d.vessel}
              maxLength={120}
              onChange={(e) => setD({ ...d, vessel: e.target.value })}
              disabled={busy}
            />
          </FormField>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            data-testid="shipment-details-save"
            {...(!dirty ? { disabledReason: "Change a field to save." } : {})}
          >
            Save Details
          </Button>
          {dirty ? (
            <Button type="button" variant="ghost" onClick={() => setD(initial)} disabled={busy}>
              Undo Changes
            </Button>
          ) : null}
          {dirty ? (
            <span className="t-small text-ink-muted" data-testid="shipment-details-unsaved">
              You have unsaved changes.
            </span>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
