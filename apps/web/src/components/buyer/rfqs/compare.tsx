"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  EmptyState,
  ErrorState,
  InlineAlert,
  QuotationComparisonTable,
  RecordId,
  Skeleton,
  type ComparedQuotation,
} from "@tenzen/ui";
import Link from "@/components/link";
import { OrderRef } from "@/components/buyer/orders/order-ref";
import { LoadFailure } from "@/components/supplier/states";
import {
  compareRfqQuotations,
  getRfq,
  type ApiFailure,
  type ComparisonColumn,
  type QuotationAcceptResult,
  type Rfq,
  type RfqComparison,
} from "./api";
import { compareCount, COMPARE_MAX } from "./compare-url";
import { describeActionFailure, orderText } from "./labels";
import { QuotationDialogs, type QuotationDialog, type QuotationRef } from "./quotation-actions";

type Load<T> =
  { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: T };
type Notice = { tone: "success" | "warning"; title: string; body?: string } | null;

const percent = (v: number | null) => (v === null ? null : `${Math.round(v)}%`);

/** RFQ-07 column → the DS table's column (no ratings, B-23; null metrics render "—"). */
function toCompared(c: ComparisonColumn, rfqUnit: string | null | undefined): ComparedQuotation {
  const unit = c.unit || rfqUnit || "unit";
  return {
    id: c.quotation.id,
    supplier: { name: c.supplier.name, verificationLevel: c.supplier.verificationLevel },
    status: c.quotation.status,
    version: c.quotation.version,
    currency: c.unitPrice.currency,
    unitPriceMinor: c.unitPrice.amountMinor,
    totalMinor: c.total.amountMinor,
    unit: { one: unit, other: unit },
    moq: c.moq ?? null,
    leadTimeDays: c.leadTimeDays ?? null,
    incoterm: c.incoterm ?? null,
    port: c.port ?? null,
    paymentTerms: c.paymentTerms ?? null,
    validUntil: c.validUntil ?? null,
    certifications: c.supplier.certifications,
    responseRate: percent(c.supplier.metrics.responseRate),
    yearsInBusiness: c.supplier.yearsInBusiness ?? null,
    onTimeRate: percent(c.supplier.metrics.onTimeRate),
    samples: c.sampleTerms ?? null,
    notes: c.notes ?? null,
    attachments: c.attachments.map((a) => ({ name: a.fileName, href: a.contentUrl })),
  };
}

/**
 * WF-018 `/buyer/rfqs/:id/compare` (RFQ-07, BQT-04..06; spec 04 §10). The URL carries the 2–4 selected quotation ids
 * (BR-RFQ-15); fewer or more show a state that sends the buyer back to the RFQ instead of calling RFQ-07. The DS
 * `QuotationComparisonTable` renders the columns ("Lowest" only within one currency, "Fastest", badges, "—" for
 * missing metrics, no ratings per B-23). Accept Quotation / Request Changes / Reject per column only when the column's
 * server `actions` say so; the dialogs are WF-017's (accept sends one Idempotency-Key per attempt). After accept the
 * order is plain text "ORD-… · Pending Supplier Acceptance" (CTO D2). No Export: the CSV is a proposed feature behind
 * FF_EXTRA_EXPORTS (B-38, off) with no contract endpoint.
 */
export function RfqCompare({
  rfqId,
  quotationIds,
  readOnly,
  reasonCodes,
  acceptShipTo = false,
}: {
  rfqId: string;
  quotationIds: string[];
  readOnly: boolean;
  reasonCodes: boolean;
  /** FF_ACCEPT_SHIP_TO (B-69): the accept modal shows the ship-to snapshot. */
  acceptShipTo?: boolean;
}) {
  const count = compareCount(quotationIds.length);
  const [rfq, setRfq] = useState<Load<Rfq>>({ state: "loading" });
  const [cmp, setCmp] = useState<Load<RfqComparison> | null>(
    count === "ok" ? { state: "loading" } : null,
  );
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<QuotationDialog>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const idsKey = quotationIds.join(",");

  /** The RFQ (header, order text, ownership) and, for a valid selection, the comparison; a newer load wins. */
  const fetchAll = useCallback(() => {
    const n = ++seq.current;
    const ids = idsKey ? idsKey.split(",") : [];
    return Promise.all([
      getRfq(rfqId),
      compareCount(ids.length) === "ok" ? compareRfqQuotations(rfqId, ids) : null,
    ]).then(([r, c]) => {
      if (n !== seq.current) return;
      setRfq(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
      setCmp(
        c === null
          ? null
          : c.ok
            ? { state: "ready", data: c.data }
            : { state: "error", failure: c },
      );
    });
  }, [rfqId, idsKey]);
  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);
  const reload = () => void fetchAll();
  const retry = () => {
    setRfq({ state: "loading" });
    if (cmp) setCmp({ state: "loading" });
    void fetchAll();
  };

  const announce = (n: NonNullable<Notice>) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };
  const done = (message: string, accept?: QuotationAcceptResult) => {
    if (accept) {
      announce({
        tone: "success",
        title: message,
        body: `Order ${orderText(accept.order)}. The supplier is asked to accept it by ${formatDate(accept.order.acceptanceDeadline)}.`,
      });
    } else announce({ tone: "success", title: message });
    reload();
  };

  const rfqHref = `/buyer/rfqs/${encodeURIComponent(rfqId)}`;
  const backToRfq = (
    <Button asChild variant="secondary">
      <Link href={rfqHref}>Back to RFQ</Link>
    </Button>
  );

  if (rfq.state === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-4 w-48 max-w-full" />
          <Skeleton className="h-8 w-72 max-w-full" />
        </div>
        <QuotationComparisonTable quotations={[]} loading />
      </div>
    );
  }
  const notFound =
    (rfq.state === "error" && rfq.failure.status === 404) ||
    (cmp?.state === "error" && cmp.failure.status === 404);
  if (notFound) {
    return (
      <div data-testid="rfq-not-found">
        <EmptyState
          headingLevel={1}
          title="RFQ not found"
          description="This RFQ doesn't exist or belongs to another company."
          action={
            <Button asChild variant="secondary">
              <Link href="/buyer/rfqs">Go to My RFQs</Link>
            </Button>
          }
        />
      </div>
    );
  }
  if (rfq.state === "error") {
    return (
      <LoadFailure
        failure={rfq.failure}
        onRetry={retry}
        resource="this RFQ"
        next={`${rfqHref}/compare`}
        exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
      />
    );
  }

  const r = rfq.data;
  const refOf = (q: ComparedQuotation): QuotationRef => ({
    id: q.id,
    supplierName: q.supplier.name,
    total: { amountMinor: Number(q.totalMinor), currency: q.currency },
  });
  const columns = cmp?.state === "ready" ? cmp.data.columns : [];
  const actionsOf = (id: string) =>
    readOnly ? null : (columns.find((c) => c.quotation.id === id)?.actions ?? null);
  const unavailable =
    cmp?.state === "error" && cmp.failure.status === 422
      ? cmp.failure.issues.map((i) => {
          const at = /^quotationIds\.(\d+)$/.exec(i.path);
          const id = at ? quotationIds[Number(at[1])] : undefined;
          return id ? `${id}: ${i.message}` : i.message;
        })
      : null;

  let body;
  if (count === "too-few") {
    body = (
      <div data-testid="compare-too-few">
        <EmptyState
          title={
            quotationIds.length === 0
              ? "Select quotations to compare"
              : "Select one more quotation to compare"
          }
          description="Choose two to four quotations from the RFQ's supplier responses to compare them side by side."
          action={backToRfq}
        />
      </div>
    );
  } else if (count === "too-many") {
    body = (
      <div data-testid="compare-too-many">
        <EmptyState
          title={`Compare up to ${COMPARE_MAX} quotations`}
          description={`You selected ${quotationIds.length} quotations. Go back to the RFQ and choose two to four to compare them side by side.`}
          action={backToRfq}
        />
      </div>
    );
  } else if (!cmp || cmp.state === "loading") {
    body = <QuotationComparisonTable quotations={[]} loading />;
  } else if (unavailable) {
    body = (
      <div data-testid="compare-unavailable">
        <EmptyState
          title="These quotations can't be compared"
          description={
            <>
              Only submitted quotations on this RFQ can be compared.
              {unavailable.length ? (
                <ul className="mt-2 flex flex-col gap-1">
                  {unavailable.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              ) : null}
            </>
          }
          action={backToRfq}
        />
      </div>
    );
  } else if (cmp.state === "error") {
    body = (
      <div data-testid="compare-error">
        <ErrorState
          title="We couldn't load the comparison"
          message={describeActionFailure(cmp.failure, "quotation")}
          {...(cmp.failure.requestId ? { errorRef: cmp.failure.requestId } : {})}
          onRetry={retry}
          supportHref="/help"
        />
      </div>
    );
  } else {
    body = (
      <QuotationComparisonTable
        caption={`Quotations for ${r.id}`}
        quotations={cmp.data.columns.map((c) => toCompared(c, cmp.data.rfq.unit ?? r.unit))}
        renderActions={(q) => {
          const a = actionsOf(q.id);
          if (!a || !(a.accept || a.requestRevision || a.reject)) {
            return (
              <span className="t-small text-ink-muted" data-testid={`compare-actions-${q.id}`}>
                No actions available
              </span>
            );
          }
          return (
            <div
              className="flex flex-col items-stretch gap-2"
              data-testid={`compare-actions-${q.id}`}
            >
              {a.accept ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setDialog({ kind: "accept", q: refOf(q) })}
                  aria-label={`Accept Quotation ${q.id}`}
                >
                  Accept Quotation
                </Button>
              ) : null}
              {a.requestRevision ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDialog({ kind: "revision", q: refOf(q) })}
                  aria-label={`Request Changes to ${q.id}`}
                >
                  Request Changes
                </Button>
              ) : null}
              {a.reject ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDialog({ kind: "reject", q: refOf(q) })}
                  aria-label={`Reject ${q.id}`}
                >
                  Reject
                </Button>
              ) : null}
            </div>
          );
        }}
      />
    );
  }

  const qty =
    r.quantity === null
      ? null
      : `${r.quantity.toLocaleString("en-US")}${r.unit ? ` ${r.unit}` : ""}`;

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) min-w-0 flex-col gap-6"
      data-testid="compare-page"
    >
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/buyer" },
          { label: "RFQs", href: "/buyer/rfqs" },
          { label: r.id, href: rfqHref },
          { label: "Compare" },
        ]}
      />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="t-h1 text-ink">Compare Quotations</h1>
          <p className="t-body min-w-0 break-words text-ink-muted">
            <RecordId id={r.id} />
            {` · ${r.title}`}
            {qty ? ` · ${qty}` : ""}
          </p>
          {r.order ? (
            <p className="t-body-strong text-ink" data-testid="compare-order">
              <OrderRef order={r.order} testId="compare-order" />
            </p>
          ) : null}
        </div>
        <Button asChild variant="outline">
          <Link href={rfqHref} data-testid="compare-back">
            Back to RFQ
          </Link>
        </Button>
      </header>

      <div
        ref={noticeRef}
        tabIndex={-1}
        className="outline-none"
        aria-live="polite"
        data-testid="compare-notice"
      >
        {notice ? (
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        ) : null}
      </div>

      {body}

      <QuotationDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        reasonCodes={reasonCodes}
        onDone={done}
        onConflict={reload}
        shipTo={
          acceptShipTo
            ? {
                rfqDestination:
                  rfq.state === "ready"
                    ? { destinationCountry: rfq.data.destinationCountry, destinationPort: rfq.data.destinationPort }
                    : null,
              }
            : null
        }
      />
    </div>
  );
}
