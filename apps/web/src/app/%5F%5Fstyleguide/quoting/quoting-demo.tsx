"use client";
import {
  Button,
  DeadlineCountdown,
  FormField,
  Input,
  MoneyField,
  QuotationComparisonTable,
  QuotationLineEditor,
  RadioGroup,
  Select,
  StepPreview,
  Stepper,
  SummaryRail,
  Switch,
  ValidityChip,
  VersionDiff,
  formatQuantity,
  lineTotalMinor,
  type ComparedQuotation,
  type QuotationLineValue,
} from "@tenzen/ui";
import { formatMoney, type Currency } from "@tenzen/shared";
import { useState, type ReactNode } from "react";
import { DemoSection, SubHeading } from "../section";

/*
 * Demo-only fixtures (fictional, spec 11 companies). Shipped screens get all of this from the RFQ / BQT / SQT APIs;
 * the components never fetch. A fixed clock keeps the countdowns stable for the e2e checks.
 */
const NOW = Date.parse("2026-11-30T12:00:00Z");
const pieces = { one: "Piece", other: "Pieces" };

type CompareState = "three" | "two" | "four" | "mixed" | "loading" | "empty";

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

/** Visible, announced result of the last demo action (stands in for the screen's real handler). */
function ActionLog({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p role="status" data-testid={`${id}-log`} className="t-small min-h-5 text-ink-muted">
      {children}
    </p>
  );
}

const BASE: ComparedQuotation[] = [
  {
    id: "QT-55102",
    supplier: { name: "Ananta Apparels", href: "#SUP-1003", verificationLevel: "audited" },
    status: "submitted",
    currency: "USD",
    unitPriceMinor: 108n,
    totalMinor: 2_160_000n,
    unit: pieces,
    moq: 5000,
    leadTimeDays: 35,
    incoterm: "FOB",
    port: "Chattogram",
    paymentTerms: "T/T 30/70",
    validUntil: "2026-12-12",
    certifications: ["GOTS", "BSCI"],
    responseRate: "98%",
    yearsInBusiness: 15,
    onTimeRate: null,
    samples: "7 days, $40.00",
    notes: "Price includes printed logo, one colour.",
    attachments: [{ name: "PI-draft-QT-55102.pdf", href: "#PI-draft-QT-55102" }],
  },
  {
    id: "QT-55108",
    supplier: {
      name: "Dhaleshwari Knit Composite",
      href: "#SUP-1007",
      verificationLevel: "verified",
    },
    status: "submitted",
    currency: "USD",
    unitPriceMinor: 114n,
    totalMinor: 2_280_000n,
    unit: pieces,
    moq: 3000,
    leadTimeDays: 30,
    incoterm: "FOB",
    port: "Chattogram",
    paymentTerms: "L/C at sight",
    validUntil: "2026-12-02",
    certifications: ["GOTS"],
    responseRate: null,
    yearsInBusiness: 9,
    onTimeRate: null,
    samples: null,
    notes: null,
    attachments: null,
  },
  {
    id: "QT-55111",
    supplier: {
      name: "Rupsha Jute Mills",
      href: "#SUP-1001",
      verificationLevel: "verified_exporter",
    },
    status: "revised",
    version: 2,
    currency: "USD",
    unitPriceMinor: 112n,
    totalMinor: 2_240_000n,
    unit: pieces,
    moq: 2000,
    leadTimeDays: 28,
    incoterm: "CIF",
    port: "Hamburg",
    paymentTerms: "T/T 30/70",
    validUntil: "2026-11-30",
    certifications: null,
    responseRate: "92%",
    yearsInBusiness: 22,
    onTimeRate: null,
    samples: "5 days, free",
    notes: "Revised after the buyer asked for a lower price and L/C terms.",
    attachments: [
      { name: "spec-sheet-tote.pdf", href: "#spec-sheet-tote" },
      { name: "carton-label.png", href: "#carton-label" },
    ],
  },
  {
    id: "QT-55119",
    supplier: { name: "Karukaj Crafts", verificationLevel: "unverified" },
    status: "submitted",
    currency: "USD",
    unitPriceMinor: 125n,
    totalMinor: 2_500_000n,
    unit: pieces,
    moq: null,
    leadTimeDays: null,
    incoterm: null,
    port: null,
    paymentTerms: null,
    validUntil: "2026-12-20",
  },
];

const MIXED: ComparedQuotation[] = [
  BASE[0]!,
  { ...BASE[1]!, currency: "BDT", unitPriceMinor: 13_200n, totalMinor: 264_000_000n },
];

export function QuotingDemo() {
  return (
    <>
      <CompareDemo />
      <MoneyDemo />
      <ValidityDemo />
      <VersionDiffDemo />
      <StepperDemo />
    </>
  );
}

/* ---------------------------------------------------------------- Compare */
function CompareDemo() {
  const [state, setState] = useState<CompareState>("three");
  const [log, setLog] = useState("");
  const quotations =
    state === "two"
      ? BASE.slice(0, 2)
      : state === "four"
        ? BASE
        : state === "mixed"
          ? MIXED
          : state === "empty"
            ? []
            : BASE.slice(0, 3);
  return (
    <DemoSection
      id="ds-compare"
      title="Quotation Comparison"
      intro="WF-018, spec 04 §10. 2–4 quotations as columns; criteria row labels stay pinned while the table scrolls sideways inside its own frame. Best value per row in slate blue with “Lowest” / “Fastest” (BR-QT-10); Lowest only when all quotations share a currency. Verification badges per BR-VER-14; missing metrics show “—”. No ratings (B-23)."
    >
      <StateSwitch
        name="Comparison"
        value={state}
        onChange={setState}
        states={[
          { value: "three", label: "Three" },
          { value: "two", label: "Two" },
          { value: "four", label: "Four" },
          { value: "mixed", label: "Mixed currency" },
          { value: "loading", label: "Loading" },
          { value: "empty", label: "Empty" },
        ]}
      />
      <QuotationComparisonTable
        caption="Quotations for RFQ-8821 Organic Cotton Tote Bag"
        quotations={quotations}
        loading={state === "loading"}
        now={NOW}
        headingLevel={3}
        emptyAction={
          <Button variant="primary" onClick={() => setState("three")}>
            Back to Supplier Responses
          </Button>
        }
        renderActions={(q) => (
          <>
            <Button variant="primary" size="sm" onClick={() => setLog(`Accept quotation: ${q.id}`)}>
              Accept Quotation<span className="sr-only"> {q.id}</span>
            </Button>
            <Button size="sm" onClick={() => setLog(`Request changes: ${q.id}`)}>
              Request Changes<span className="sr-only"> {q.id}</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setLog(`Reject: ${q.id}`)}>
              Reject<span className="sr-only"> {q.id}</span>
            </Button>
          </>
        )}
      />
      <ActionLog id="compare">{log}</ActionLog>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ Money */
function MoneyDemo() {
  const [currency, setCurrency] = useState<Currency>("USD");
  const [freight, setFreight] = useState(false);
  const [line, setLine] = useState<QuotationLineValue>({
    quantity: 1500,
    unitPriceMinor: 920n,
    freightMinor: 115_000n,
  });
  const [sample, setSample] = useState<bigint | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  return (
    <DemoSection
      id="ds-money"
      title="Money Field and Price Lines"
      intro="WF-047, spec 05 §9. Amounts are typed as text and kept as bigint minor units with an ISO currency (no floats, no conversion). Total = quantity × unit price (BR-QT-08), calculated as you type; the server confirms it on submit. The freight line is BR-QT-11 (proposed, FF_QUOTATION_TEMPLATES, off by default)."
    >
      <div className="flex flex-wrap items-end gap-6">
        <FormField label="Currency" className="w-40">
          <Select
            value={currency}
            onValueChange={(v) => setCurrency(v as Currency)}
            options={[
              { value: "USD", label: "USD" },
              { value: "BDT", label: "BDT" },
            ]}
          />
        </FormField>
        <Switch label="Freight line (flag on)" checked={freight} onCheckedChange={setFreight} />
      </div>
      <div className="max-w-2xl">
        <QuotationLineEditor
          value={line}
          onChange={setLine}
          currency={currency}
          unit={pieces}
          showFreight={freight}
          freightLabel="Freight (DAP)"
        />
      </div>
      <SubHeading>Standalone money field</SubHeading>
      <div className="flex max-w-md flex-col gap-2">
        <FormField
          label="Sample cost"
          optional
          hint="For example 40.00. Leave empty if samples are free."
          error={sampleError ?? undefined}
        >
          <MoneyField
            currency={currency}
            valueMinor={sample}
            onValueChange={(v) => {
              setSample(v);
              setSampleError(null);
            }}
            onValidityChange={setSampleError}
          />
        </FormField>
        <p className="t-small text-ink-muted" data-testid="money-value">
          Stored value:{" "}
          {sample === null
            ? "empty"
            : `${sample.toString()} minor units (${formatMoney({ amountMinor: sample, currency })})`}
        </p>
      </div>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Validity */
function ValidityDemo() {
  return (
    <DemoSection
      id="ds-validity"
      title="Validity and Deadlines"
      intro="WF-018, WF-047, WF-048, WF-016. A date-only validity is valid through the end of that day in UTC and expired from 00:00 UTC the next day (BR-QT-13). The countdown is text, so the tone is never the only signal. Fixed clock here: 30 Nov 2026, 12:00 UTC."
    >
      <ul aria-label="Validity chip states" className="flex flex-wrap gap-3">
        <li>
          <ValidityChip until="2026-12-12" now={NOW} />
        </li>
        <li>
          <ValidityChip until="2026-12-02" now={NOW} />
        </li>
        <li>
          <ValidityChip until="2026-11-30" now={NOW} />
        </li>
        <li>
          <ValidityChip until="2026-11-29" now={NOW} />
        </li>
        <li>
          <ValidityChip until="2026-12-05T18:00:00Z" label="Quotes due" now={NOW} />
        </li>
      </ul>
      <div className="flex flex-wrap gap-8">
        <DeadlineCountdown until="2026-12-05T18:00:00Z" now={NOW} />
        <DeadlineCountdown until="2026-11-30T15:30:00Z" now={NOW} />
        <DeadlineCountdown until="2026-11-28" now={NOW} />
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------ VersionDiff */
type DiffState = "default" | "loading" | "error" | "unchanged";
function VersionDiffDemo() {
  const [state, setState] = useState<DiffState>("default");
  const fields = [
    { key: "unit", label: "Unit price", from: "$1.19", to: "$1.12" },
    { key: "total", label: "Total price", from: "$23,800.00", to: "$22,400.00" },
    { key: "lead", label: "Lead time", from: "28 days", to: "28 days" },
    { key: "payment", label: "Payment terms", from: "T/T 30/70", to: "L/C at sight" },
    { key: "incoterm", label: "Shipping terms", from: "FOB Chattogram", to: "FOB Chattogram" },
    {
      key: "notes",
      label: "Notes to buyer",
      from: null,
      to: "Revised after the buyer asked for L/C terms.",
    },
  ];
  return (
    <DemoSection
      id="ds-version-diff"
      title="Version Diff"
      intro="WF-018, WF-047, WF-048, BR-QT-05. A revision creates version n+1; the diff extends FieldDiff (old value in <del>, new in <ins>, visible version labels). Unchanged fields sit behind a toggle."
    >
      <StateSwitch
        name="Version diff"
        value={state}
        onChange={setState}
        states={[
          { value: "default", label: "Default" },
          { value: "loading", label: "Loading" },
          { value: "error", label: "Error" },
          { value: "unchanged", label: "No changes" },
        ]}
      />
      <div className="max-w-3xl">
        <VersionDiff
          recordId="QT-55111"
          from={{ version: 1, submittedAt: "2026-11-24T09:00:00Z" }}
          to={{ version: 2, submittedAt: "2026-11-28T10:00:00Z" }}
          fields={state === "unchanged" ? fields.filter((f) => f.from === f.to) : fields}
          note={
            state === "default"
              ? "Please quote L/C at sight and check if $1.12 is possible."
              : undefined
          }
          loading={state === "loading"}
          error={state === "error" ? "The version history did not load. Please try again." : null}
          errorRef="ERR-QT41"
          onRetry={() => setState("default")}
        />
      </div>
    </DemoSection>
  );
}

/* ---------------------------------------------------- Stepper + summary */
const STEPS = [
  { id: "product", label: "Product", description: "Name, category, specifications" },
  { id: "quantity", label: "Quantity & price", description: "Quantity, target price" },
  { id: "delivery", label: "Delivery & shipping", description: "Destination, incoterm, date" },
  { id: "payment", label: "Payment & visibility", description: "Terms, deadline, suppliers" },
];

function StepperDemo() {
  const [step, setStep] = useState(1);
  const [railLoading, setRailLoading] = useState(false);
  const [log, setLog] = useState("");
  const [product, setProduct] = useState("Organic Cotton Tote Bag");
  const [qty] = useState(20000);
  const target = 110n;
  const est = lineTotalMinor(qty, target);
  const preview = step === STEPS.length;
  return (
    <DemoSection
      id="ds-stepper"
      title="RFQ Stepper, Preview and Summary Rail"
      intro="CTO D1 / spec 04 §9: four steps plus a read-only Preview with an Edit control per section. Completed steps are buttons that go back. Below 768 px the compact variant shows “Step n of 4” and the summary rail collapses behind a disclosure."
    >
      <Switch label="Summary loading" checked={railLoading} onCheckedChange={setRailLoading} />
      <Stepper
        steps={STEPS}
        current={step}
        previewLabel="Preview"
        onStepSelect={setStep}
        mobile="compact"
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          {preview ? (
            <StepPreview
              headingLevel={3}
              sections={[
                {
                  id: "product",
                  title: "Product",
                  onEdit: () => setStep(0),
                  items: [
                    { label: "Product name", value: product },
                    { label: "Category", value: "Bags & Packaging" },
                    { label: "Sample required", value: null },
                  ],
                },
                {
                  id: "quantity",
                  title: "Quantity & price",
                  onEdit: () => setStep(1),
                  items: [
                    { label: "Quantity", value: formatQuantity(qty, pieces) },
                    {
                      label: "Target unit price",
                      value: formatMoney({ amountMinor: target, currency: "USD" }),
                    },
                  ],
                },
                {
                  id: "delivery",
                  title: "Delivery & shipping",
                  onEdit: () => setStep(2),
                  items: [
                    { label: "Destination", value: "Hamburg, Germany" },
                    { label: "Incoterm", value: "FOB Chattogram" },
                  ],
                },
                {
                  id: "payment",
                  title: "Payment & visibility",
                  onEdit: () => setStep(3),
                  items: [
                    { label: "Payment preference", value: "T/T 30/70" },
                    { label: "Quote deadline", value: "5 Dec 2026" },
                    { label: "Supplier visibility", value: "All verified suppliers" },
                  ],
                },
              ]}
            />
          ) : (
            <div className="rounded-lg border border-line bg-surface-raised p-4 md:p-5">
              <h3 className="t-h3 text-ink">{STEPS[step]!.label}</h3>
              {step === 0 ? (
                <FormField label="Product name" required className="mt-3 max-w-md">
                  <Input value={product} onChange={(e) => setProduct(e.target.value)} />
                </FormField>
              ) : (
                <p className="t-body mt-2 text-ink-muted">
                  Form fields for this step live in the RFQ screen (T3-23).
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            {step > 0 ? <Button onClick={() => setStep(step - 1)}>Back</Button> : null}
            <Button variant="ghost" onClick={() => setLog("Draft saved")}>
              Save as Draft
            </Button>
            {preview ? (
              <Button variant="primary" onClick={() => setLog("Submit RFQ")}>
                Submit RFQ
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setStep(step + 1)}>
                {step === STEPS.length - 1 ? "Review RFQ" : `Continue to ${STEPS[step + 1]!.label}`}
              </Button>
            )}
          </div>
          <ActionLog id="stepper">{log}</ActionLog>
        </div>
        <SummaryRail
          title="RFQ Summary"
          headingLevel={3}
          loading={railLoading}
          items={[
            { label: "Product", value: product },
            { label: "Quantity", value: formatQuantity(qty, pieces) },
            {
              label: "Target",
              value: `${formatMoney({ amountMinor: target, currency: "USD" })} / Piece`,
            },
            { label: "Incoterm", value: step >= 2 ? "FOB Chattogram" : null },
          ]}
          total={{
            label: "Est. Total",
            value: est === null ? null : formatMoney({ amountMinor: est, currency: "USD" }),
          }}
          note="After you submit, the RFQ is published and suppliers can quote until the deadline."
        />
      </div>
    </DemoSection>
  );
}
