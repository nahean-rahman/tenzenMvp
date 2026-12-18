"use client";
import { Paperclip } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  DateText,
  Drawer,
  ErrorState,
  LoadingRegion,
  Money,
  QuotationStatusBadge,
  RecordId,
  SkeletonText,
  ValidityChip,
  VerificationBadge,
  VersionDiff,
  type VersionDiffField,
} from "@tenzen/ui";
import { getQuotation, type ApiFailure, type BuyerQuotation, type QuotationTerms } from "./api";
import { describeActionFailure } from "./labels";
import type { QuotationDialog } from "./quotation-actions";
import Link from "@/components/link";
import { OrderRef } from "@/components/buyer/orders/order-ref";

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; q: BuyerQuotation };

const qty = (n: number | null, unit: string | null) =>
  n === null ? null : `${n.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;
const days = (n: number | null) => (n === null ? null : `${n} ${n === 1 ? "day" : "days"}`);
const terms = (t: QuotationTerms) =>
  [
    [
      "Unit price",
      <Money key="u" amountMinor={t.unitPrice.amountMinor} currency={t.unitPrice.currency} />,
    ],
    ["Quantity", qty(t.quantity, t.unit)],
    ...(t.freight
      ? [
          [
            "Freight",
            <Money key="f" amountMinor={t.freight.amountMinor} currency={t.freight.currency} />,
          ],
        ]
      : []),
    ["Total", <Money key="t" amountMinor={t.total.amountMinor} currency={t.total.currency} />],
    ["MOQ", t.moq === null ? null : t.moq.toLocaleString("en-US")],
    ["Lead time", days(t.leadTimeDays)],
    ["Shipping terms", [t.incoterm, t.port].filter(Boolean).join(" · ") || null],
    ["Payment terms", t.paymentTerms],
    ["Valid until", t.validUntil ? <DateText key="v" value={`${t.validUntil}T00:00:00Z`} /> : null],
    ["Samples", t.sampleTerms],
    ["Notes", t.notes],
  ] as [string, ReactNode][];

/** Comparable plain values per term label (money as minor units + currency, never formatted floats). */
const plain = (t: QuotationTerms): Record<string, string> => ({
  "Unit price": `${t.unitPrice.amountMinor} ${t.unitPrice.currency}`,
  Quantity: qty(t.quantity, t.unit) ?? "",
  Freight: t.freight ? `${t.freight.amountMinor} ${t.freight.currency}` : "",
  Total: `${t.total.amountMinor} ${t.total.currency}`,
  MOQ: t.moq === null ? "" : String(t.moq),
  "Lead time": days(t.leadTimeDays) ?? "",
  "Shipping terms": [t.incoterm, t.port].filter(Boolean).join(" · "),
  "Payment terms": t.paymentTerms ?? "",
  "Valid until": t.validUntil ?? "",
  Samples: t.sampleTerms ?? "",
  Notes: t.notes ?? "",
});

/** VersionDiff fields from the previous and the current version's terms (BR-QT-05). */
function diffFields(prev: QuotationTerms, cur: QuotationTerms): VersionDiffField[] {
  const before = new Map(terms(prev));
  const [p, c] = [plain(prev), plain(cur)];
  return terms(cur).map(([label, to]) => ({
    key: label,
    label,
    from: before.get(label) ?? "—",
    to: to ?? "—",
    changed: p[label] !== c[label],
  }));
}

/**
 * WF-017 row action "View" (BQT-02): the quotation's current terms, the supplier with its verification badge
 * (BR-VER-14), the open revision request, the decision, the version history with the diff to the previous version
 * (BR-QT-05), and the decision buttons the server allows (`actions`). The order created on accept is plain text (D2).
 * The page remounts it per quotation (`key`); `reloadKey` refetches quietly after an action.
 */
export function QuotationDrawer({
  quotationId,
  reloadKey,
  readOnly,
  onClose,
  onShortlist,
  onOpenDialog,
  respondLink,
}: {
  quotationId: string | null;
  /** Changes after any action on the page, so an open drawer shows the latest state. */
  reloadKey: number;
  readOnly: boolean;
  onClose: () => void;
  onShortlist: (id: string) => void;
  onOpenDialog: (d: NonNullable<QuotationDialog>) => void;
  /**
   * Read-only callers (the WF-017 all-quotations list) pass where the buyer can respond: the source RFQ or inquiry.
   * It shows only while the server still allows a decision, so a read-only drawer is never a dead end.
   */
  respondLink?: { href: string; label: string } | null;
}) {
  const [res, setRes] = useState<State>({ state: "loading" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!quotationId) return;
    let live = true;
    void getQuotation(quotationId).then((r) => {
      if (live) setRes(r.ok ? { state: "ready", q: r.data } : { state: "error", failure: r });
    });
    return () => {
      live = false;
    };
  }, [quotationId, reloadKey, tick]);

  const q = res.state === "ready" ? res.q : null;
  const ref = q ? { id: q.id, supplierName: q.supplier.name, total: q.total } : null;
  const a = q && !readOnly ? q.actions : null;
  const anyAction = a && (a.shortlist || a.requestRevision || a.reject || a.accept);
  const canRespond =
    readOnly &&
    respondLink &&
    q &&
    (q.actions.requestRevision || q.actions.reject || q.actions.accept);
  const prev = q && q.versions.length > 1 ? q.versions[q.versions.length - 2] : null;

  return (
    <Drawer
      open={quotationId !== null}
      onOpenChange={(o) => !o && onClose()}
      title={quotationId ? `Quotation ${quotationId}` : "Quotation"}
      {...(q ? { description: `${q.supplier.name} · version ${q.version}` } : {})}
      width="lg"
      {...(canRespond
        ? {
            footer: (
              <div
                className="flex flex-wrap justify-end gap-2"
                data-testid="quotation-drawer-respond"
              >
                <Button asChild variant="primary">
                  <Link href={respondLink.href}>{respondLink.label}</Link>
                </Button>
              </div>
            ),
          }
        : {})}
      {...(anyAction && ref
        ? {
            footer: (
              <div
                className="flex flex-wrap justify-end gap-2"
                data-testid="quotation-drawer-actions"
              >
                {a.shortlist ? (
                  <Button variant="outline" onClick={() => onShortlist(ref.id)}>
                    Shortlist
                  </Button>
                ) : null}
                {a.requestRevision ? (
                  <Button
                    variant="outline"
                    onClick={() => onOpenDialog({ kind: "revision", q: ref })}
                  >
                    Request Revision
                  </Button>
                ) : null}
                {a.reject ? (
                  <Button
                    variant="outline"
                    onClick={() => onOpenDialog({ kind: "reject", q: ref })}
                  >
                    Reject
                  </Button>
                ) : null}
                {a.accept ? (
                  <Button
                    variant="primary"
                    onClick={() => onOpenDialog({ kind: "accept", q: ref })}
                  >
                    Accept Quotation
                  </Button>
                ) : null}
              </div>
            ),
          }
        : {})}
    >
      {/* Focusable so keyboard users can scroll the drawer body when it holds no link or button (axe
          scrollable-region-focusable). */}
      <div
        data-testid="quotation-drawer"
        role="region"
        aria-label={quotationId ? `Quotation ${quotationId} details` : "Quotation details"}
        tabIndex={0}
        className="rounded-sm focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      >
        {res.state === "loading" ? (
          <LoadingRegion label="Loading the quotation">
            <SkeletonText lines={10} />
          </LoadingRegion>
        ) : res.state === "error" ? (
          <ErrorState
            headingLevel={3}
            title="We couldn't load this quotation"
            message={describeActionFailure(res.failure, "quotation")}
            {...(res.failure.requestId ? { errorRef: res.failure.requestId } : {})}
            onRetry={() => {
              setRes({ state: "loading" });
              setTick((t) => t + 1);
            }}
          />
        ) : (
          <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-center gap-2">
              <RecordId id={res.q.id} />
              <QuotationStatusBadge status={res.q.status} />
              {res.q.shortlisted ? (
                <span className="t-small text-ink-muted">Shortlisted</span>
              ) : null}
              <VerificationBadge level={res.q.supplier.verificationLevel} />
              {res.q.validUntil &&
              ["submitted", "revised", "revision_requested"].includes(res.q.status) ? (
                <ValidityChip until={res.q.validUntil} />
              ) : null}
            </div>
            {res.q.order ? (
              <p className="t-body-strong text-ink" data-testid="quotation-order">
                <OrderRef order={res.q.order} testId="quotation-order" />
              </p>
            ) : null}
            {res.q.revisionRequest ? (
              <div className="rounded-md border border-line bg-surface px-3 py-2">
                <p className="t-label-caps text-ink-muted uppercase">Revision requested</p>
                <p className="t-body text-ink whitespace-pre-line">{res.q.revisionRequest.note}</p>
              </div>
            ) : null}
            {res.q.decision.rejectReason ||
            res.q.decision.rejectNote ||
            res.q.decision.withdrawReason ? (
              <div className="rounded-md border border-line bg-surface px-3 py-2">
                <p className="t-label-caps text-ink-muted uppercase">
                  {res.q.decision.withdrawReason ? "Withdrawal reason" : "Rejection reason"}
                </p>
                <p className="t-body text-ink whitespace-pre-line">
                  {res.q.decision.withdrawReason ??
                    res.q.decision.rejectReason ??
                    res.q.decision.rejectNote}
                </p>
              </div>
            ) : null}
            <section aria-labelledby="qt-terms-h" className="flex flex-col gap-2">
              <h3 id="qt-terms-h" className="t-h3 text-ink">
                Terms
              </h3>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 md:grid-cols-[minmax(8rem,auto)_1fr]">
                {terms(res.q).map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="t-small text-ink-muted">{label}</dt>
                    <dd className="t-body text-ink whitespace-pre-line">
                      {value ?? <span className="text-ink-muted italic">Not given</span>}
                    </dd>
                  </div>
                ))}
              </dl>
              {res.q.attachments.length ? (
                <ul className="flex flex-col gap-1">
                  {res.q.attachments.map((f) => (
                    <li key={f.uploadId}>
                      <a
                        href={f.contentUrl}
                        className="t-body inline-flex items-center gap-1 rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      >
                        <Paperclip aria-hidden="true" size={14} />
                        {f.fileName}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
            {prev ? (
              <VersionDiff
                recordId={res.q.id}
                from={{ version: prev.version, submittedAt: prev.submittedAt }}
                to={{ version: res.q.version, submittedAt: res.q.submittedAt }}
                fields={diffFields(prev, res.q)}
                {...(prev.revisionRequest ? { note: prev.revisionRequest.note } : {})}
              />
            ) : null}
          </div>
        )}
      </div>
    </Drawer>
  );
}
