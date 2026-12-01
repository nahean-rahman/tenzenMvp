"use client";
import { Paperclip } from "lucide-react";
import { useId, type ReactNode } from "react";
import { formatMoney, type Currency } from "@tenzen/shared";
import { cn } from "../cn";
import { formatCount, formatQuantity, metricText, type UnitLabel } from "../lib/discovery";
import { bestIndices, compareCountState, sameCurrency, type BestLabel } from "../lib/quoting";
import type { VerificationLevel } from "../status";
import { StatusBadge, VerificationBadge } from "./badge";
import { DefaultLink, type LinkComponent } from "./link";
import { LoadingRegion, Skeleton } from "./skeleton";
import { EmptyState, type StateHeadingLevel } from "./states";
import { ValidityChip } from "./validity";

export interface ComparedQuotation {
  /** Quotation number, e.g. "QT-55102". */
  id: string;
  supplier: { name: string; href?: string; verificationLevel: VerificationLevel };
  /** Quotation status key (spec 09), shown as a StatusBadge. */
  status?: string;
  /** Version number when revised (v2, v3…). */
  version?: number;
  currency: Currency;
  unitPriceMinor: bigint | number;
  totalMinor: bigint | number;
  /** Unit the price is per (singular/plural). */
  unit: UnitLabel;
  moq?: number | null;
  leadTimeDays?: number | null;
  incoterm?: string | null;
  port?: string | null;
  paymentTerms?: string | null;
  /** `YYYY-MM-DD`: valid through the end of that day in UTC (BR-QT-13). */
  validUntil?: string | null;
  certifications?: readonly string[] | null;
  /** Supplier metrics; null renders "—" (metrics not available yet; no ratings, B-23). */
  responseRate?: string | null;
  yearsInBusiness?: number | null;
  onTimeRate?: string | null;
  samples?: string | null;
  notes?: string | null;
  attachments?: readonly { name: string; href: string }[] | null;
}

export interface QuotationComparisonTableProps {
  /** 2–4 quotations (spec 04 §10). One shows a "select another" state; more than 4 shows the first four. */
  quotations: readonly ComparedQuotation[];
  /** Table caption / accessible name. Default "Quotation comparison". */
  caption?: string;
  /** Per-column actions (Accept quotation, Request changes, Reject), rendered in the last row. */
  renderActions?: (q: ComparedQuotation) => ReactNode;
  /** Fixed clock for the validity countdown (tests, styleguide). */
  now?: Date | number;
  loading?: boolean;
  /** Empty state for fewer than two quotations. */
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  headingLevel?: StateHeadingLevel;
  linkComponent?: LinkComponent;
  className?: string;
}

const DASH = "—";

/** "—" with screen-reader text, so an empty metric is never read as "dash". */
function Missing() {
  return (
    <>
      <span aria-hidden="true">{DASH}</span>
      <span className="sr-only">Not available</span>
    </>
  );
}

function BestTag({ label }: { label: BestLabel }) {
  return (
    <span className="t-mono-caps inline-flex rounded-sm bg-slate-teal-100 px-1.5 text-slate-teal-700 uppercase">
      {label}
    </span>
  );
}

interface Row {
  key: string;
  label: string;
  cell: (q: ComparedQuotation) => ReactNode;
  best?: { indices: number[]; label: BestLabel };
}

/**
 * Side-by-side quotation comparison (WF-018, spec 04 §10). A real table: quotations are columns (`th scope="col"`
 * with supplier, verification badge per BR-VER-14 and QT number), criteria are row headers (`th scope="row"`) that
 * stay pinned at the left while the table scrolls sideways inside its own focusable, named region (never the page).
 * Best value per row (BR-QT-10): slate-blue tint plus a visible "Lowest" / "Fastest" tag, never orange and never
 * colour alone. "Lowest" price is only marked when every quotation uses the same currency (no conversion); otherwise
 * a note says why. Missing values read "—" with "Not available" for screen readers. No ratings (B-23).
 */
export function QuotationComparisonTable({
  quotations,
  caption = "Quotation comparison",
  renderActions,
  now,
  loading,
  emptyTitle = "Select quotations to compare",
  emptyDescription = "Choose two to four quotations from the RFQ's supplier responses to compare them side by side.",
  emptyAction,
  headingLevel,
  linkComponent: Link = DefaultLink,
  className,
}: QuotationComparisonTableProps) {
  const captionId = useId();
  const noteId = useId();
  const state = compareCountState(quotations.length);
  if (loading) {
    return (
      <LoadingRegion label="Loading quotations" className={className}>
        <div
          aria-hidden="true"
          className="flex gap-4 overflow-hidden rounded-lg border border-line bg-surface-raised p-4"
        >
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex min-w-40 flex-1 flex-col gap-3">
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              {Array.from({ length: 6 }, (_, j) => (
                <Skeleton key={j} className="h-4 w-full" />
              ))}
            </div>
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (state === "empty" || state === "too-few") {
    return (
      <EmptyState
        className={className}
        title={state === "empty" ? emptyTitle : "Select one more quotation to compare"}
        description={emptyDescription}
        action={emptyAction}
        headingLevel={headingLevel}
      />
    );
  }
  const qs = quotations.slice(0, 4);
  const currencies = qs.map((q) => q.currency);
  const oneCurrency = sameCurrency(currencies);
  const money = (v: bigint | number, c: Currency) => formatMoney({ amountMinor: v, currency: c });

  const rows: Row[] = [
    {
      key: "unit-price",
      label: "Unit price",
      cell: (q) => (
        <>
          <span className="t-body-strong text-ink tabular-nums">
            {money(q.unitPriceMinor, q.currency)}
          </span>
          <span className="t-small block text-ink-muted">per {q.unit.one}</span>
        </>
      ),
      best: {
        indices: bestIndices(
          qs.map((q) => q.unitPriceMinor),
          currencies,
        ),
        label: "Lowest",
      },
    },
    {
      key: "total",
      label: "Total price",
      cell: (q) => (
        <span className="t-body-strong text-ink tabular-nums">
          {money(q.totalMinor, q.currency)}
        </span>
      ),
      best: {
        indices: bestIndices(
          qs.map((q) => q.totalMinor),
          currencies,
        ),
        label: "Lowest",
      },
    },
    {
      key: "moq",
      label: "MOQ",
      cell: (q) => (q.moq == null ? <Missing /> : formatQuantity(q.moq, q.unit)),
    },
    {
      key: "lead-time",
      label: "Lead time",
      cell: (q) =>
        q.leadTimeDays == null ? (
          <Missing />
        ) : (
          `${formatCount(q.leadTimeDays)} day${q.leadTimeDays === 1 ? "" : "s"}`
        ),
      best: { indices: bestIndices(qs.map((q) => q.leadTimeDays)), label: "Fastest" },
    },
    {
      key: "shipping",
      label: "Shipping terms",
      cell: (q) =>
        q.incoterm || q.port ? [q.incoterm, q.port].filter(Boolean).join(" ") : <Missing />,
    },
    { key: "payment", label: "Payment terms", cell: (q) => q.paymentTerms || <Missing /> },
    {
      key: "validity",
      label: "Valid until",
      cell: (q) =>
        q.validUntil ? <ValidityChip until={q.validUntil} label="" now={now} /> : <Missing />,
    },
    {
      key: "certifications",
      label: "Certifications",
      cell: (q) => (q.certifications?.length ? q.certifications.join(", ") : <Missing />),
    },
    { key: "response-rate", label: "Response rate", cell: (q) => cellText(q.responseRate) },
    {
      key: "years",
      label: "Years in business",
      cell: (q) => cellText(q.yearsInBusiness),
    },
    { key: "on-time", label: "On-time delivery", cell: (q) => cellText(q.onTimeRate) },
    { key: "samples", label: "Samples", cell: (q) => q.samples || <Missing /> },
    {
      key: "notes",
      label: "Notes",
      cell: (q) =>
        q.notes ? (
          <span className="block whitespace-pre-line [overflow-wrap:anywhere]">{q.notes}</span>
        ) : (
          <Missing />
        ),
    },
    {
      key: "attachments",
      label: "Attachments",
      cell: (q) =>
        q.attachments?.length ? (
          <ul className="flex flex-col gap-1">
            {q.attachments.map((a) => (
              <li key={a.href}>
                <Link
                  href={a.href}
                  className="t-small inline-flex min-h-6 items-center gap-1 text-ink underline underline-offset-2 [overflow-wrap:anywhere] hover:text-brand-orange-ink max-md:min-h-11"
                >
                  <Paperclip aria-hidden="true" size={12} className="shrink-0" />
                  {a.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <Missing />
        ),
    },
  ];

  const labelCell =
    "sticky left-0 z-[1] w-32 min-w-32 border-r border-line bg-surface-raised px-3 py-3 text-left align-top md:w-44 md:min-w-44";
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      {!oneCurrency ? (
        <p id={noteId} className="t-small text-ink-muted" role="note">
          These quotations use different currencies ({[...new Set(currencies)].join(", ")}), so no
          lowest price is marked. Prices are shown as quoted, without conversion.
        </p>
      ) : null}
      <div
        role="region"
        aria-labelledby={captionId}
        aria-describedby={!oneCurrency ? noteId : undefined}
        tabIndex={0}
        className="relative min-w-0 overflow-x-auto rounded-lg border border-line bg-surface-raised focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        data-testid="quotation-compare"
      >
        <table
          className="w-full border-separate border-spacing-0 text-left"
          data-columns={qs.length}
        >
          <caption id={captionId} className="sr-only">
            {caption}, {qs.length} quotations
          </caption>
          <thead>
            <tr>
              <td className={cn(labelCell, "border-b bg-slate-teal-25")}>
                <span className="t-label-caps text-ink-muted uppercase">Criteria</span>
              </td>
              {qs.map((q) => (
                <th
                  key={q.id}
                  scope="col"
                  className="min-w-44 border-b border-line bg-slate-teal-25 px-3 py-3 align-top font-normal md:min-w-52"
                >
                  <span className="flex flex-col items-start gap-1.5">
                    {q.supplier.href ? (
                      <Link
                        href={q.supplier.href}
                        className="t-body-strong text-ink underline underline-offset-2 [overflow-wrap:anywhere] hover:text-brand-orange-ink"
                      >
                        {q.supplier.name}
                      </Link>
                    ) : (
                      <span className="t-body-strong text-ink [overflow-wrap:anywhere]">
                        {q.supplier.name}
                      </span>
                    )}
                    <VerificationBadge level={q.supplier.verificationLevel} />
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="t-mono-id text-ink">{q.id}</span>
                      {q.version && q.version > 1 ? (
                        <span className="t-small text-ink-muted">v{q.version}</span>
                      ) : null}
                      {q.status ? <StatusBadge domain="quotation" status={q.status} /> : null}
                    </span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-row={r.key}>
                <th scope="row" className={cn(labelCell, "t-body-strong border-b text-ink")}>
                  {r.label}
                </th>
                {qs.map((q, i) => {
                  const best = r.best?.indices.includes(i) ? r.best.label : null;
                  return (
                    <td
                      key={q.id}
                      className={cn(
                        "t-body border-b border-line px-3 py-3 align-top text-ink",
                        best && "bg-slate-teal-50",
                      )}
                      data-best={best ?? undefined}
                    >
                      <span className="flex flex-col items-start gap-1">
                        {best ? <BestTag label={best} /> : null}
                        <span>{r.cell(q)}</span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
            {renderActions ? (
              <tr data-row="actions">
                <th scope="row" className={cn(labelCell, "t-body-strong text-ink")}>
                  Actions
                </th>
                {qs.map((q) => (
                  <td key={q.id} className="px-3 py-3 align-top">
                    <div className="flex flex-col items-stretch gap-2">{renderActions(q)}</div>
                  </td>
                ))}
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="t-small text-ink-muted">
        Best value per row is marked{" "}
        <span className="rounded-sm bg-slate-teal-100 px-1 text-slate-teal-700">Lowest</span> or{" "}
        <span className="rounded-sm bg-slate-teal-100 px-1 text-slate-teal-700">Fastest</span>.
        Showing {qs.length} of {quotations.length} selected quotations.
      </p>
    </div>
  );
}

function cellText(v: string | number | null | undefined) {
  const t = metricText(v);
  return t === DASH ? <Missing /> : t;
}
