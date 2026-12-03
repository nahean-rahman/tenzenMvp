"use client";
import {
  ActivityTimeline,
  Button,
  CheckoutStepper,
  Input,
  Money,
  OrderDeadline,
  OrderLifecycleStepper,
  OrderLinesTable,
  OrderStatusBadge,
  PaymentStatusBadge,
  RadioGroup,
  STATUS_MAP,
  ShipmentStatusBadge,
  SupplierDraftCard,
  type ActivityEvent,
  type CheckoutStepId,
  type OrderLineView,
} from "@tenzen/ui";
import { useState, type ReactNode } from "react";
import { DemoSection, SubHeading } from "../section";

/*
 * Demo-only fixtures (fictional, spec 11 records ORD-24018 etc.). Shipped screens get all of this from the ORD / SORD /
 * AORD APIs; the components never fetch. A fixed clock keeps dates and countdowns stable for e2e.
 */
const NOW = Date.parse("2026-11-30T12:00:00Z");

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

/* ---------------------------------------------------------------- Badges */
function BadgesDemo() {
  return (
    <DemoSection
      id="ds-order-status"
      title="Order, Shipment and Payment Status"
      intro="Spec 08 names for every order, shipment and payment status. A Pending Supplier Acceptance order past its deadline reads “Cancelled — not accepted in time” before the nightly job runs (D12). Disputed is a chip next to the status, never a status (BR-ORD-02). Before the supplier accepts there is no payment record yet (D1)."
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-3">
          <SubHeading>Order</SubHeading>
          <ul aria-label="Order statuses" className="flex flex-wrap gap-2">
            {Object.keys(STATUS_MAP.order).map((k) => (
              <li key={k}>
                <OrderStatusBadge status={k} />
              </li>
            ))}
            <li>
              <OrderStatusBadge status="pending_supplier_acceptance" effectiveStatus="cancelled" />
            </li>
            <li>
              <OrderStatusBadge status="in_transit" hasOpenDispute />
            </li>
          </ul>
        </div>
        <div className="flex flex-col gap-3">
          <SubHeading>Shipment</SubHeading>
          <ul aria-label="Shipment statuses" className="flex flex-wrap gap-2">
            {Object.keys(STATUS_MAP.shipment).map((k) => (
              <li key={k}>
                <ShipmentStatusBadge status={k} />
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-3">
          <SubHeading>Payment</SubHeading>
          <ul aria-label="Payment statuses" className="flex flex-wrap gap-2">
            {Object.keys(STATUS_MAP.payment).map((k) => (
              <li key={k}>
                <PaymentStatusBadge status={k} />
              </li>
            ))}
            <li>
              <PaymentStatusBadge status={null} />
            </li>
          </ul>
        </div>
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------- Lifecycle */
type LifeState =
  "in_transit" | "on_hold" | "cancelled" | "rejected" | "late" | "completed" | "loading";
const REACHED = {
  draft: "2026-11-02T08:10:00Z",
  pending_supplier_acceptance: "2026-11-02T08:30:00Z",
  accepted: "2026-11-03T09:12:00Z",
  processing: "2026-11-04T07:00:00Z",
  ready_for_shipment: "2026-11-17T10:00:00Z",
  shipped: "2026-11-18T06:00:00Z",
  in_transit: "2026-11-20T04:00:00Z",
};

function LifecycleDemo() {
  const [state, setState] = useState<LifeState>("in_transit");
  const common = { reachedAt: REACHED, orientation: "auto" as const };
  const props =
    state === "on_hold"
      ? {
          status: "on_hold",
          fromStatus: "processing",
          side: { at: "2026-11-25T10:00:00Z", by: "Tenzen Operations" },
        }
      : state === "cancelled"
        ? {
            status: "cancelled",
            reachedAt: {
              draft: REACHED.draft,
              pending_supplier_acceptance: REACHED.pending_supplier_acceptance,
            },
            side: {
              at: "2026-11-03T08:00:00Z",
              by: "Emma Schneider",
              reason: "Ordered the wrong colour; placing a new order.",
            },
          }
        : state === "rejected"
          ? {
              status: "rejected",
              side: {
                at: "2026-11-03T08:00:00Z",
                reason: "Natural jute is out of stock until January.",
              },
            }
          : state === "late"
            ? {
                status: "pending_supplier_acceptance",
                effectiveStatus: "cancelled",
                side: { at: "2026-11-07T08:30:00Z" },
              }
            : state === "completed"
              ? { status: "completed" }
              : { status: "in_transit", eta: "2026-12-12" };
  return (
    <DemoSection
      id="ds-lifecycle"
      title="Order Lifecycle Stepper"
      intro="The fixed 10 steps (Draft → Completed) with dates, the current step marked in text, and the side states Cancelled, Rejected and On Hold summarised above the list. Vertical in a side rail; with orientation auto it turns horizontal once the component is 1024 px wide."
    >
      <StateSwitch
        name="Lifecycle"
        value={state}
        onChange={setState}
        states={[
          { value: "in_transit", label: "In transit" },
          { value: "on_hold", label: "On hold" },
          { value: "cancelled", label: "Cancelled" },
          { value: "rejected", label: "Rejected" },
          { value: "late", label: "Not accepted in time" },
          { value: "completed", label: "Completed" },
          { value: "loading", label: "Loading" },
        ]}
      />
      <div className="rounded-lg border border-line bg-surface-raised p-4 md:p-6">
        <OrderLifecycleStepper
          {...common}
          {...props}
          label="Lifecycle of ORD-24018"
          loading={state === "loading"}
        />
      </div>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Activity */
const ACTOR_SUP = {
  kind: "supplier" as const,
  name: "Farhana Akter",
  companyName: "Rupsha Jute Mills",
  role: "Owner",
};
const ACTOR_BUY = {
  kind: "buyer" as const,
  name: "Emma Schneider",
  companyName: "Hamburg Home GmbH",
  role: "Manager",
};
const ACTIVITY: ActivityEvent[] = [
  {
    id: "a9",
    kind: "staff_note",
    visibility: "staff",
    actor: { kind: "staff", name: "Rafiq Islam", role: "Operations" },
    note: "Asked Maersk for a berth update at Colombo.",
    occurredAt: "2026-11-26T11:00:00Z",
  },
  {
    id: "a8",
    kind: "shipment_status",
    shipmentId: "SHP-7731",
    shipmentStatus: "in_transit",
    actor: ACTOR_SUP,
    visibility: "parties",
    occurredAt: "2026-11-20T04:00:00Z",
  },
  {
    id: "a7",
    kind: "document_uploaded",
    metadata: { documentKind: "bl" },
    actor: ACTOR_SUP,
    visibility: "parties",
    occurredAt: "2026-11-18T09:00:00Z",
  },
  {
    id: "a6",
    kind: "tracking_added",
    shipmentId: "SHP-7731",
    actor: ACTOR_SUP,
    visibility: "parties",
    occurredAt: "2026-11-18T06:30:00Z",
  },
  {
    id: "a5",
    kind: "shipment_created",
    shipmentId: "SHP-7731",
    actor: ACTOR_SUP,
    visibility: "parties",
    occurredAt: "2026-11-17T10:05:00Z",
  },
  {
    id: "a4",
    kind: "progress_note",
    actor: ACTOR_SUP,
    visibility: "parties",
    note: "Printing finished; lamination 80 % done.",
    occurredAt: "2026-11-12T08:00:00Z",
  },
  {
    id: "a3",
    kind: "status_changed",
    fromStatus: "accepted",
    toStatus: "processing",
    actor: ACTOR_SUP,
    visibility: "parties",
    occurredAt: "2026-11-04T07:00:00Z",
  },
  {
    id: "a2",
    kind: "status_changed",
    fromStatus: "pending_supplier_acceptance",
    toStatus: "accepted",
    actor: ACTOR_SUP,
    visibility: "parties",
    occurredAt: "2026-11-03T09:12:00Z",
  },
  {
    id: "a1",
    kind: "status_changed",
    fromStatus: "draft",
    toStatus: "pending_supplier_acceptance",
    actor: ACTOR_BUY,
    visibility: "parties",
    occurredAt: "2026-11-02T08:30:00Z",
  },
];

type ActState = "party" | "staff" | "loading" | "empty" | "error";
function ActivityDemo() {
  const [state, setState] = useState<ActState>("party");
  const [extra, setExtra] = useState<ActivityEvent[]>([]);
  const base = state === "staff" ? ACTIVITY : ACTIVITY.filter((e) => e.visibility !== "staff");
  return (
    <DemoSection
      id="ds-activity"
      title="Activity Timeline"
      intro="Order events with actor (04 §11, 06 §9, CTO D8), newest first: a verb-first title, who (name, company, role) and when, and any reason or note as plain text. Staff views tag staff-only rows. New rows are announced politely."
    >
      <StateSwitch
        name="Activity"
        value={state}
        onChange={(s) => {
          setState(s);
          setExtra([]);
        }}
        states={[
          { value: "party", label: "Party view" },
          { value: "staff", label: "Staff view" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
          { value: "error", label: "Error" },
        ]}
      />
      <div>
        <Button
          variant="outline"
          onClick={() =>
            setExtra((x) => [
              {
                id: `n${x.length}`,
                kind: "shipment_delayed",
                metadata: { reason: "port_congestion" },
                actor: ACTOR_SUP,
                visibility: "parties",
                occurredAt: new Date(NOW + 60_000 * (x.length + 1)).toISOString(),
              },
              ...x,
            ])
          }
          disabled={state !== "party" && state !== "staff"}
        >
          Simulate New Activity
        </Button>
      </div>
      <div className="rounded-lg border border-line bg-surface-raised p-4 md:p-6">
        <ActivityTimeline
          label="Activity on ORD-24018"
          events={state === "empty" ? [] : [...extra, ...base]}
          showVisibility={state === "staff"}
          loading={state === "loading"}
          {...(state === "error"
            ? {
                error: "The activity for ORD-24018 didn't load. Nothing on the order changed.",
                onRetry: () => setState("party"),
              }
            : {})}
        />
      </div>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Deadlines */
function DeadlineDemo() {
  return (
    <DemoSection
      id="ds-deadline"
      title="Order Deadlines"
      intro="Auto-cancel 5 days after the order is placed (BR-ORD-05) and auto-confirm 7 days after delivery (BR-ORD-16). The words carry the meaning: caution at 2 days or less, error under 24 h. Fixed clock: 30 Nov 2026 12:00 UTC."
    >
      <ul aria-label="Auto-cancel examples" className="flex flex-wrap gap-2">
        {[
          "2026-12-04T09:00:00Z",
          "2026-12-02T08:00:00Z",
          "2026-11-30T17:00:00Z",
          "2026-11-29T08:00:00Z",
        ].map((at) => (
          <li key={at}>
            <OrderDeadline kind="auto_cancel" at={at} now={NOW} />
          </li>
        ))}
        <li>
          <OrderDeadline kind="auto_confirm" at="2026-12-04T10:40:00Z" now={NOW} />
        </li>
      </ul>
      <div className="flex flex-col gap-2">
        <OrderDeadline kind="auto_cancel" at="2026-12-04T09:00:00Z" now={NOW} variant="inline" />
        <OrderDeadline kind="auto_confirm" at="2026-12-04T10:40:00Z" now={NOW} variant="inline" />
        <OrderDeadline
          kind="auto_confirm"
          at="2026-12-04T10:40:00Z"
          now={NOW}
          variant="inline"
          viewer="supplier"
        />
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ Lines */
const LINES: OrderLineView[] = [
  {
    id: "l1",
    name: "Laminated Jute Tote Bag, 2-colour print",
    productId: "PRD-4401",
    description: "38 × 42 cm, natural",
    quantity: 12_000,
    unit: "Pieces",
    unitPriceMinor: 138,
    lineTotalMinor: 1_656_000,
    moq: 5_000,
    belowMoq: false,
  },
];
const DRAFT_A: OrderLineView[] = [
  {
    id: "d1",
    name: "Natural Jute Shopping Bag",
    productId: "PRD-4402",
    quantity: 5_000,
    unit: "Pieces",
    unitPriceMinor: 145,
    lineTotalMinor: 725_000,
    moq: 1_000,
    belowMoq: false,
  },
];
const DRAFT_B: OrderLineView[] = [
  {
    id: "d2",
    name: "Terry Bath Towel 500 GSM",
    productId: "PRD-4420",
    quantity: 1_200,
    unit: "Pieces",
    unitPriceMinor: 295,
    lineTotalMinor: 354_000,
    moq: 2_000,
    belowMoq: true,
  },
  {
    id: "d3",
    name: "Hand Towel 400 GSM",
    productId: "PRD-4421",
    quantity: 3_000,
    unit: "Pieces",
    unitPriceMinor: 110,
    lineTotalMinor: 330_000,
    moq: 1_000,
    belowMoq: false,
  },
];

type LinesState = "lines" | "edit" | "bdt" | "loading" | "empty" | "error";
function LinesDemo() {
  const [state, setState] = useState<LinesState>("lines");
  const [qty, setQty] = useState<Record<string, string>>({ d2: "1,200", d3: "3,000" });
  const [log, setLog] = useState("");
  const lines = state === "edit" ? DRAFT_B : state === "empty" ? [] : LINES;
  return (
    <DemoSection
      id="ds-lines"
      title="Order Lines Table"
      intro="Items, unit price, amount and totals in the order's currency (minor units, never converted). A table from 672 px of its own width, cards below. Below-MOQ lines say so in text; with FF_DIRECT_ORDER_MOQ_CHECK off it is a warning only (B-40)."
    >
      <StateSwitch
        name="Lines"
        value={state}
        onChange={setState}
        states={[
          { value: "lines", label: "Order" },
          { value: "edit", label: "Editable draft" },
          { value: "bdt", label: "BDT" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
          { value: "error", label: "Error" },
        ]}
      />
      <div className="rounded-lg border border-line bg-surface-raised p-4 md:p-6">
        <OrderLinesTable
          label={state === "edit" ? "Items in draft ORD-24031" : "Items in ORD-24018"}
          showCaption
          lines={lines}
          currency={state === "bdt" ? "BDT" : "USD"}
          shippingMinor={0}
          shippingLabel="Shipping (FOB)"
          shippingNote="Per agreed incoterm"
          loading={state === "loading"}
          {...(state === "error"
            ? {
                error: "The items didn't load. Try again in a moment.",
                onRetry: () => setState("lines"),
              }
            : {})}
          {...(state === "edit"
            ? {
                renderQuantity: (l: OrderLineView) => (
                  <Input
                    aria-label={`Quantity of ${l.name} (${l.unit})`}
                    inputMode="numeric"
                    value={qty[l.id] ?? ""}
                    onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                    className="w-28 text-right"
                  />
                ),
                renderActions: (l: OrderLineView) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setLog(`Remove ${l.name}`)}
                    aria-label={`Remove ${l.name}`}
                  >
                    Remove
                  </Button>
                ),
              }
            : {})}
        />
      </div>
      <ActionLog id="lines">{log}</ActionLog>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Checkout */
function CheckoutDemo() {
  const [step, setStep] = useState<CheckoutStepId>("cart");
  const [log, setLog] = useState("");
  const next: Record<CheckoutStepId, CheckoutStepId | null> = {
    cart: "review",
    review: "confirm",
    confirm: null,
  };
  return (
    <DemoSection
      id="ds-checkout"
      title="Checkout Stepper and Draft Cards"
      intro="WF-020…022 (D-01 tracking only). Each supplier's Draft order is the cart (CTO D6): supplier and badge, lines with MOQ warnings, Move to RFQ, Remove and Delete Draft. No platform fee line (B-17). The page's single Checkout action is the only orange button in its region."
    >
      <CheckoutStepper
        current={step}
        onStepSelect={(id) => {
          setStep(id);
          setLog(`Back to ${id}`);
        }}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <SupplierDraftCard
            orderId="ORD-24031"
            supplier={{
              name: "Rupsha Jute Mills",
              verificationLevel: "verified_exporter",
              href: "#rupsha",
            }}
            meta="Ships from Chattogram · Lead time 25–30 days"
            lines={DRAFT_A}
            currency="USD"
            onRemoveLine={(l) => setLog(`Remove ${l.name}`)}
            onDelete={() => setLog("Delete draft ORD-24031")}
          />
          <SupplierDraftCard
            orderId="ORD-24032"
            supplier={{ name: "Nakshi Home", verificationLevel: "verified" }}
            lines={DRAFT_B}
            currency="USD"
            moveToRfqHref="#move-to-rfq"
            onRemoveLine={(l) => setLog(`Remove ${l.name}`)}
            onDelete={() => setLog("Delete draft ORD-24032")}
          />
        </div>
        <aside
          aria-labelledby="ds-checkout-summary"
          className="flex flex-col gap-3 self-start rounded-lg border border-line bg-surface-raised p-4"
        >
          <h3 id="ds-checkout-summary" className="t-h3 text-ink">
            Order Summary
          </h3>
          <dl className="t-body grid grid-cols-[1fr_auto] gap-y-1">
            <dt className="text-ink-muted">Subtotal</dt>
            <dd className="m-0 text-right">
              <Money amountMinor={1_409_000n} />
            </dd>
            <dt className="text-ink-muted">Shipping</dt>
            <dd className="m-0 text-right text-ink-muted">Per agreed incoterm</dd>
          </dl>
          <Button
            variant="primary"
            fullWidth
            onClick={() => {
              const n = next[step];
              if (n) setStep(n);
              setLog(n ? `Continue to ${n}` : "Place order");
            }}
          >
            {step === "confirm"
              ? "Place Order"
              : step === "review"
                ? "Continue to Payment"
                : "Checkout"}
          </Button>
          <p className="t-small text-ink-muted">
            Orders are sent to each supplier for acceptance. Unaccepted orders auto-cancel after 5
            days.
          </p>
        </aside>
      </div>
      <ActionLog id="checkout">{log}</ActionLog>
    </DemoSection>
  );
}

export function OrdersDemo() {
  return (
    <>
      <BadgesDemo />
      <LifecycleDemo />
      <ActivityDemo />
      <DeadlineDemo />
      <LinesDemo />
      <CheckoutDemo />
    </>
  );
}
