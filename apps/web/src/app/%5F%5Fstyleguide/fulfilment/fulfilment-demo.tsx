"use client";
import {
  Button,
  DeliveryConfirmDialog,
  DocumentList,
  EMPTY_SHIPMENT_DELAY,
  EMPTY_SHIPMENT_EVENT,
  ExceptionChip,
  KpiTile,
  KpiTileGrid,
  ORDER_SIGNALS,
  OrderActionDialog,
  RadioGroup,
  ShipmentDelayFields,
  ShipmentEventFields,
  ShipmentTracker,
  Switch,
  validateShipmentDelay,
  validateShipmentEvent,
  type DeliveryConfirmResult,
  type DocumentItem,
  type OrderAction,
  type OrderActionResult,
  type OrderSignal,
  type ShipmentDelayDraft,
  type ShipmentEventDraft,
  type TrackerEvent,
  type TrackerShipment,
  type UploadContext,
} from "@tenzen/ui";
import type { OrderStatus } from "@tenzen/shared";
import { useRef, useState, type ReactNode } from "react";
import { DemoSection } from "../section";

/*
 * Demo-only fixtures (fictional, spec 11: ORD-24018 / SHP-7731, Maersk, Chattogram → Hamburg). Shipped screens get all
 * of this from the BSHP / SSHP / ASHP / ORD APIs; the components never fetch. A fixed clock keeps dates stable for e2e.
 */
const NOW = Date.parse("2026-11-30T12:00:00Z");
const TODAY = "2026-11-30";

function StateSwitch<T extends string>({
  name,
  value,
  onChange,
  states,
}: {
  name: string;
  value: T;
  onChange: (s: T) => void;
  states: readonly { value: T; label: string }[];
}) {
  return (
    <RadioGroup
      aria-label={`${name} demo state`}
      orientation="horizontal"
      value={value}
      onValueChange={(v) => onChange(v as T)}
      options={states.map((s) => ({ value: s.value, label: s.label }))}
    />
  );
}

function ActionLog({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p role="status" data-testid={`${id}-log`} className="t-small min-h-5 text-ink-muted">
      {children}
    </p>
  );
}

/** Demo upload: progresses quickly and resolves an upload id (the screen calls UPL-01/02). */
async function demoUpload(file: File, ctx: UploadContext) {
  for (const p of [30, 70, 100]) {
    if (ctx.signal.aborted) throw new Error("Cancelled");
    await new Promise((r) => setTimeout(r, 60));
    ctx.onProgress(p);
  }
  return { id: `upl-${file.name}` };
}

/* ---------------------------------------------------------------- Tracker */
const SHIPMENT: TrackerShipment = {
  id: "SHP-7731",
  orderId: "ORD-24018",
  status: "in_transit",
  method: "sea_fcl",
  carrierName: "Maersk",
  trackingNumber: "MSKU 7731902",
  trackingUrl: "#maersk-tracking",
  vessel: "Maersk Kensington 247W",
  containerNo: "MSKU 7731902",
  origin: "Chattogram, BD",
  destination: "Hamburg, DE",
  eta: "2026-12-12",
  newEta: "2026-12-16",
  delayed: true,
  delayReason: "port_congestion",
  delayNote: "Berth queue at Colombo transshipment; Maersk expects 4 days.",
  missingTracking: false,
};
const EVENTS: TrackerEvent[] = [
  {
    id: "t1",
    status: "picked_up",
    location: "Factory, Khulna",
    occurredAt: "2026-11-16T09:10:00Z",
    source: "supplier",
    author: "Farhana Akter",
  },
  {
    id: "t2",
    status: "at_origin_port",
    location: "Chattogram port",
    occurredAt: "2026-11-17T15:45:00Z",
    source: "supplier",
    author: "Farhana Akter",
  },
  {
    id: "t3",
    status: "departed",
    location: "Chattogram port",
    occurredAt: "2026-11-18T04:20:00Z",
    source: "supplier",
    author: "Farhana Akter",
  },
  {
    id: "t4",
    status: "in_transit",
    location: "Colombo (transshipment)",
    occurredAt: "2026-11-24T08:00:00Z",
    source: "admin",
    note: "Container on board the feeder to Colombo.",
  },
];

type TrackState = "delayed" | "missing" | "delivered" | "none" | "loading" | "error";
function TrackerDemo() {
  const [state, setState] = useState<TrackState>("delayed");
  const [extra, setExtra] = useState<TrackerEvent[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [log, setLog] = useState("");
  const shipment: TrackerShipment =
    state === "missing"
      ? {
          ...SHIPMENT,
          status: "departed",
          trackingNumber: null,
          trackingUrl: null,
          carrierName: null,
          delayed: false,
          missingTracking: true,
          newEta: null,
        }
      : state === "delivered"
        ? { ...SHIPMENT, status: "delivered", delayed: false, deliveredAt: "2026-11-28T10:40:00Z" }
        : SHIPMENT;
  const events =
    state === "none"
      ? []
      : state === "missing"
        ? EVENTS.slice(0, 3)
        : state === "delivered"
          ? [
              ...EVENTS,
              {
                id: "t5",
                status: "delivered",
                location: "Hamburg",
                occurredAt: "2026-11-28T10:40:00Z",
                source: "supplier" as const,
                author: "Farhana Akter",
              },
            ]
          : [...EVENTS, ...extra];
  return (
    <DemoSection
      id="ds-tracker"
      title="Shipment Tracker"
      intro="WF-027 / WF-052 / WF-098 with manual tracking (D-02): status, carrier and tracking number with the carrier's own tracking page, method, ETA (the reported new ETA wins), route, the BR-SHP-02 flags in text, and the event timeline with the latest marked Current. New events are announced politely."
    >
      <StateSwitch
        name="Tracker"
        value={state}
        onChange={(s) => {
          setState(s);
          setExtra([]);
          setLog("");
        }}
        states={[
          { value: "delayed", label: "Delayed" },
          { value: "missing", label: "Missing tracking" },
          { value: "delivered", label: "Delivered" },
          { value: "none", label: "No events" },
          { value: "loading", label: "Loading" },
          { value: "error", label: "Error" },
        ]}
      />
      <div className="rounded-lg border border-line bg-surface-raised p-4 md:p-6">
        <ShipmentTracker
          shipment={state === "loading" || state === "error" ? null : shipment}
          events={events}
          loading={state === "loading"}
          {...(state === "error"
            ? {
                error: "SHP-7731 didn't load. Try again in a moment.",
                onRetry: () => setState("delayed"),
              }
            : {})}
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setExtra((x) => [
                    ...x,
                    {
                      id: `x${x.length}`,
                      status: "arrived",
                      location: "Hamburg",
                      occurredAt: "2026-11-30T09:00:00Z",
                      source: "supplier",
                      author: "Farhana Akter",
                    },
                  ]);
                  setLog("Event recorded");
                }}
                disabled={state !== "delayed"}
              >
                Simulate New Event
              </Button>
              {state !== "none" ? (
                <Button variant="primary" onClick={() => setConfirmOpen(true)}>
                  Confirm Delivery
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      <DeliveryConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        orderId="ORD-24018"
        summary="Rupsha Jute Mills · Laminated Jute Tote Bag × 12,000"
        onUploadPhoto={demoUpload}
        onConfirm={async (r) => {
          await new Promise((res) => setTimeout(res, 150));
          setLog(`Delivery confirmed: ${JSON.stringify(r)}`);
        }}
      />
      <ActionLog id="tracker">{log}</ActionLog>
    </DemoSection>
  );
}

/* ------------------------------------------------------------ Event form */
const NEXT_STATUSES = ["in_transit", "arrived", "customs_cleared", "out_for_delivery", "delivered"];
const ORDER_MOVE: Record<string, OrderStatus> = {
  in_transit: "in_transit",
  delivered: "delivered",
};

function EventFormDemo() {
  const [ev, setEv] = useState<ShipmentEventDraft>(EMPTY_SHIPMENT_EVENT);
  const [evTried, setEvTried] = useState(false);
  const [delay, setDelay] = useState<ShipmentDelayDraft>(EMPTY_SHIPMENT_DELAY);
  const [delayTried, setDelayTried] = useState(false);
  const [log, setLog] = useState("");
  const evRef = useRef<HTMLDivElement>(null);
  const delayRef = useRef<HTMLDivElement>(null);
  const evErrors = validateShipmentEvent(ev, { now: NOW, latestAt: "2026-11-24T08:00:00Z" });
  const delayErrors = validateShipmentDelay(delay, { now: NOW });
  const focusFirstInvalid = (root: HTMLDivElement | null) =>
    root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  return (
    <DemoSection
      id="ds-event-form"
      title="Shipment Event and Delay Fields"
      intro="SSHP-05 add event (status, date and time in UTC, location, note) with the resulting order status shown before saving (BR-ORD-13), and SSHP-06 report delay (BR-SHP-03 reasons, new ETA, note required for Other). Errors show on blur and clear when fixed; submit moves focus to the first invalid field."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <form
          noValidate
          aria-labelledby="ds-event-h"
          className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setEvTried(true);
            if (Object.keys(evErrors).length) {
              requestAnimationFrame(() => focusFirstInvalid(evRef.current));
              return;
            }
            setLog(`Event saved: ${ev.status} ${ev.date}T${ev.time}Z`);
            setEv(EMPTY_SHIPMENT_EVENT);
            setEvTried(false);
          }}
        >
          <h3 id="ds-event-h" className="t-h3 text-ink">
            Add Event to SHP-7731
          </h3>
          <div ref={evRef}>
            <ShipmentEventFields
              value={ev}
              onChange={setEv}
              statusOptions={NEXT_STATUSES}
              errors={evErrors}
              showAllErrors={evTried}
              resultingOrderStatus={(s) => ORDER_MOVE[s] ?? null}
              maxDate={TODAY}
            />
          </div>
          <Button type="submit" variant="secondary" className="self-start">
            Add Event
          </Button>
        </form>
        <form
          noValidate
          aria-labelledby="ds-delay-h"
          className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setDelayTried(true);
            if (Object.keys(delayErrors).length) {
              requestAnimationFrame(() => focusFirstInvalid(delayRef.current));
              return;
            }
            setLog(`Delay reported: ${delay.reason}, new ETA ${delay.newEta}`);
            setDelay(EMPTY_SHIPMENT_DELAY);
            setDelayTried(false);
          }}
        >
          <h3 id="ds-delay-h" className="t-h3 text-ink">
            Report Delay
          </h3>
          <div ref={delayRef}>
            <ShipmentDelayFields
              value={delay}
              onChange={setDelay}
              errors={delayErrors}
              showAllErrors={delayTried}
              minDate={TODAY}
            />
          </div>
          <Button type="submit" variant="secondary" className="self-start">
            Report Delay
          </Button>
        </form>
      </div>
      <ActionLog id="event-form">{log}</ActionLog>
    </DemoSection>
  );
}

/* -------------------------------------------------------------- Documents */
const DOCS: DocumentItem[] = [
  {
    id: "d1",
    kind: "pi",
    fileName: "PI-ORD-24018.pdf",
    sizeBytes: 182_000,
    contentUrl: "#pi",
    attachedTo: "order",
    uploadedBy: { name: "Farhana Akter", companyName: "Rupsha Jute Mills" },
    uploadedAt: "2026-11-03T10:00:00Z",
  },
  {
    id: "d2",
    kind: "bl",
    fileName: "BL-draft-MSKU7731902.pdf",
    sizeBytes: 402_000,
    contentUrl: "#bl1",
    attachedTo: "shipment",
    shipmentId: "SHP-7731",
    uploadedBy: { name: "Farhana Akter", companyName: "Rupsha Jute Mills" },
    uploadedAt: "2026-11-17T09:00:00Z",
  },
  {
    id: "d3",
    kind: "bl",
    fileName: "BL-MSKU7731902.pdf",
    sizeBytes: 418_000,
    contentUrl: "#bl2",
    attachedTo: "shipment",
    shipmentId: "SHP-7731",
    uploadedBy: { name: "Farhana Akter", companyName: "Rupsha Jute Mills" },
    uploadedAt: "2026-11-18T09:00:00Z",
  },
  {
    id: "d4",
    kind: "other",
    label: "Phytosanitary certificate",
    fileName: "phyto-24018.pdf",
    sizeBytes: 96_000,
    contentUrl: "#phyto",
    attachedTo: "shipment",
    shipmentId: "SHP-7731",
    uploadedBy: { name: "Farhana Akter", companyName: "Rupsha Jute Mills" },
    uploadedAt: "2026-11-18T11:00:00Z",
  },
];

type DocState = "documents" | "writer" | "loading" | "empty" | "error";
function DocumentsDemo() {
  const [state, setState] = useState<DocState>("documents");
  const [added, setAdded] = useState<DocumentItem[]>([]);
  const [failNext, setFailNext] = useState(false);
  const [log, setLog] = useState("");
  const docs = state === "empty" ? [] : [...DOCS, ...added];
  return (
    <DemoSection
      id="ds-documents"
      title="Document List"
      intro="BR-ORD-21: one row per kind with its latest version, earlier versions behind a disclosure, a named download per file and Download All (.zip) for buyers (ORD-12). Writers add documents of the kinds their role may upload (SORD-08 key rule), PDF up to 20 MB (BR-FILE-02). Nothing is replaced or deleted: a new upload of a kind becomes its next version."
    >
      <StateSwitch
        name="Documents"
        value={state}
        onChange={(s) => {
          setState(s);
          setAdded([]);
        }}
        states={[
          { value: "documents", label: "Buyer view" },
          { value: "writer", label: "Supplier writer" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
          { value: "error", label: "Error" },
        ]}
      />
      {state === "writer" ? (
        <Switch label="Fail the next add" checked={failNext} onCheckedChange={setFailNext} />
      ) : null}
      <DocumentList
        label="Documents for ORD-24018"
        documents={docs}
        showAttachment
        archiveUrl={state === "documents" ? "#orders-ORD-24018-documents.zip" : null}
        loading={state === "loading"}
        {...(state === "error"
          ? {
              error: "The documents didn't load. Try again in a moment.",
              onRetry: () => setState("documents"),
            }
          : {})}
        {...(state === "writer"
          ? {
              upload: {
                kinds: ["packing_list", "bl", "awb", "coo", "other"],
                onUpload: demoUpload,
                onAdd: async ({ uploadId, kind, label }) => {
                  await new Promise((r) => setTimeout(r, 150));
                  if (failNext) {
                    setFailNext(false);
                    throw new Error(
                      "The document wasn't added because the connection dropped. Try again.",
                    );
                  }
                  const fileName = uploadId.replace(/^upl-/, "");
                  setAdded((a) => [
                    ...a,
                    {
                      id: `n${a.length}`,
                      kind,
                      label: label ?? null,
                      fileName,
                      sizeBytes: 20_480,
                      contentUrl: `#${fileName}`,
                      attachedTo: "shipment",
                      shipmentId: "SHP-7731",
                      uploadedBy: { name: "Farhana Akter", companyName: "Rupsha Jute Mills" },
                      uploadedAt: new Date(NOW + 60_000 * (a.length + 1)).toISOString(),
                    },
                  ]);
                  setLog(`Added ${kind}${label ? ` (${label})` : ""}: ${fileName}`);
                },
              },
            }
          : {})}
      />
      <ActionLog id="documents">{log}</ActionLog>
    </DemoSection>
  );
}

/* ----------------------------------------------------------- Order actions */
interface ActionCase {
  key: string;
  label: string;
  action: OrderAction;
}
const ACTIONS: ActionCase[] = [
  { key: "accept", label: "Accept order (supplier)", action: "accept" },
  { key: "reject", label: "Reject order (supplier)", action: "reject" },
  { key: "cancel", label: "Cancel order (buyer)", action: "cancel" },
  { key: "hold", label: "Put on hold (Ops)", action: "hold" },
  { key: "release", label: "Release hold (Ops)", action: "release" },
  { key: "force", label: "Force status (Ops)", action: "force_status" },
  { key: "deliver", label: "Mark delivered (Ops)", action: "mark_delivered" },
  { key: "extend", label: "Extend deadline (Ops)", action: "extend_deadline" },
];

function OrderActionsDemo() {
  const [open, setOpen] = useState<string | null>(null);
  const [failNext, setFailNext] = useState(false);
  const [log, setLog] = useState("");
  const c = ACTIONS.find((x) => x.key === open);
  const confirm = async (r: OrderActionResult) => {
    await new Promise((res) => setTimeout(res, 200));
    if (failNext) {
      setFailNext(false);
      throw new Error("Someone changed this order a moment ago. Reload it and try again.");
    }
    setLog(`${c?.label}: ${JSON.stringify(r)}`);
  };
  return (
    <DemoSection
      id="ds-order-actions"
      title="Order Action Dialogs"
      intro="BR-GEN-14 confirm dialogs for accept, reject, cancel, hold, release, force status, mark delivered and extend deadline. Each names the order and the consequence; every action except accept needs a 3–1000 character reason (stored in the audit log). Force status asks for the new status, mark delivered for 1–5 evidence files (BR-ORD-15), extend deadline for a later date. A failed action keeps the dialog open with the message."
    >
      <Switch label="Fail the next order action" checked={failNext} onCheckedChange={setFailNext} />
      <div className="flex flex-wrap gap-2">
        {ACTIONS.map((x) => (
          <Button key={x.key} variant="outline" onClick={() => setOpen(x.key)}>
            {x.label}
          </Button>
        ))}
      </div>
      {c ? (
        <OrderActionDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          action={c.action}
          orderId="ORD-24018"
          now={NOW}
          statusOptions={["processing", "ready_for_shipment", "shipped", "in_transit", "delivered"]}
          releaseTo="processing"
          currentDeadline="2026-12-04T09:00:00Z"
          onUploadEvidence={demoUpload}
          onConfirm={confirm}
        >
          {c.action === "accept" ? (
            <dl className="t-body grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-ink-muted">Buyer</dt>
              <dd className="text-ink">Hamburg Home GmbH</dd>
              <dt className="text-ink-muted">Total</dt>
              <dd className="text-ink">$16,560.00</dd>
            </dl>
          ) : null}
        </OrderActionDialog>
      ) : null}
      <ActionLog id="order-actions">{log}</ActionLog>
    </DemoSection>
  );
}

/* ----------------------------------------------------------- Delivery confirm */
function DeliveryDemo() {
  const [open, setOpen] = useState(false);
  const [failNext, setFailNext] = useState(false);
  const [log, setLog] = useState("");
  return (
    <DemoSection
      id="ds-delivery"
      title="Delivery Confirmation Dialog"
      intro="WF-095 (BR-ORD-14): condition Good, Damaged or Short (required), an optional JPG or PNG photo up to 10 MB and an optional note. Confirming starts payment clearance 3 days later (BR-PAY-03). Damaged and Short are recorded and shown; no automatic alert while FF_DELIVERY_CONDITION_ALERTS is off (B-91)."
    >
      <Switch label="Fail the next confirmation" checked={failNext} onCheckedChange={setFailNext} />
      <div>
        <Button variant="outline" onClick={() => setOpen(true)}>
          Confirm Delivery of ORD-23987
        </Button>
      </div>
      <DeliveryConfirmDialog
        open={open}
        onOpenChange={setOpen}
        orderId="ORD-23987"
        summary="Shapla Footwear · Derby shoes × 1,200 pairs"
        onUploadPhoto={demoUpload}
        onConfirm={async (r: DeliveryConfirmResult) => {
          await new Promise((res) => setTimeout(res, 150));
          if (failNext) {
            setFailNext(false);
            throw new Error("Delivery wasn't confirmed because the connection dropped. Try again.");
          }
          setLog(`Confirmed: ${JSON.stringify(r)}`);
        }}
      />
      <ActionLog id="delivery">{log}</ActionLog>
    </DemoSection>
  );
}

/* ------------------------------------------------------------ Exceptions + KPI */
function ExceptionsDemo() {
  return (
    <DemoSection
      id="ds-exceptions"
      title="Exception Chips"
      intro="CTO D3 signals for the Ops monitors (WF-068, WF-070) and shipment headers: always a word and an icon, with optional detail. Only approved signals show while FF_ORDER_EXCEPTION_RULES is off."
    >
      <ul aria-label="Exception signals" className="flex flex-wrap gap-2">
        {(Object.keys(ORDER_SIGNALS) as OrderSignal[]).map((s) => (
          <li key={s}>
            <ExceptionChip signal={s} />
          </li>
        ))}
        <li>
          <ExceptionChip signal="shipment_delayed" detail="Port congestion · new ETA 16 Dec 2026" />
        </li>
      </ul>
    </DemoSection>
  );
}

type KpiState = "ready" | "loading" | "partial";
function KpiDemo() {
  const [state, setState] = useState<KpiState>("ready");
  const loading = state === "loading";
  return (
    <DemoSection
      id="ds-kpi"
      title="KPI Tiles"
      intro="WF-024 / 04 §7 buyer dashboard tiles: overline label, value, optional delta with an arrow and words (never colour only); the whole tile is one link. Two per row on mobile, three on tablet, five on desktop. A failed tile shows a dash and a message while the others stay usable."
    >
      <StateSwitch
        name="KPI"
        value={state}
        onChange={setState}
        states={[
          { value: "ready", label: "Ready" },
          { value: "loading", label: "Loading" },
          { value: "partial", label: "One failed" },
        ]}
      />
      <KpiTileGrid label="Your activity">
        <li>
          <KpiTile label="Active inquiries" value={4} href="#inquiries" loading={loading} />
        </li>
        <li>
          <KpiTile label="Open RFQs" value={2} href="#rfqs" loading={loading} />
        </li>
        <li>
          <KpiTile
            label="Quotations received"
            value={7}
            href="#quotations"
            delta={{ direction: "up", text: "3 new this week" }}
            loading={loading}
          />
        </li>
        <li>
          <KpiTile
            label="Active orders"
            value={3}
            href="#orders"
            hint="1 awaiting your confirmation"
            loading={loading}
            {...(state === "partial" ? { error: "Couldn't load. Refresh to try again." } : {})}
          />
        </li>
        <li>
          <KpiTile label="Shipments in transit" value={1} href="#shipments" loading={loading} />
        </li>
      </KpiTileGrid>
    </DemoSection>
  );
}

export function FulfilmentDemo() {
  return (
    <>
      <TrackerDemo />
      <EventFormDemo />
      <DocumentsDemo />
      <DeliveryDemo />
      <OrderActionsDemo />
      <ExceptionsDemo />
      <KpiDemo />
    </>
  );
}
