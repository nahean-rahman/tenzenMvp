"use client";
// Spec-only `/supplier/rfqs/:id` (SRFQ-02; spec 05 §8 "RFQ detail"): full requirements, attachments, shipping and
// payment preferences, certifications, sample, and the buyer summary without name or contact (BR-RFQ-13: the API
// never sends them). Actions: Quote Now → the WF-047 composer prefilled from this RFQ (T3-28), or the company's
// existing quotation (View Quotation / Continue Draft) — also after the RFQ closed; Save RFQ (SRFQ-03/04); Not
// interested (SRFQ-05; Undo via SRFQ-06 only while FF_RFQ_FEED_RULES is on). The server's quote lock (BR-VER-13)
// replaces Quote Now with its reason and, for verification reasons, a link to the Verification Center.
import { BadgeCheck, EyeOff, Lock, MailCheck, Paperclip } from "lucide-react";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  DateText,
  DeadlineCountdown,
  EmptyState,
  InlineAlert,
  LoadingRegion,
  Money,
  QUOTE_LOCK_TEXT,
  QUOTE_LOCK_VERIFY_REASONS,
  RFQ_RESPONSE_STATUS,
  RecordId,
  RfqStatusBadge,
  SaveToggle,
  SkeletonDetailPage,
  SummaryRail,
  buyerSummaryParts,
  sanitiseRichTextHtml,
} from "@tenzen/ui";
import { useState } from "react";
import Link from "@/components/link";
import {
  countryLabel,
  FREQUENCY_LABELS,
  PAYMENT_PREFERENCE_LABELS,
  SHIPPING_METHOD_LABELS,
} from "@/components/buyer/rfqs/labels";
import { LoadFailure, useResource } from "@/components/supplier/states";
import {
  describeFailure,
  dismissRfq,
  getSupplierRfq,
  saveRfq,
  undoDismissRfq,
  type ApiFailure,
  type SupplierRfq,
} from "./api";
import { FEED_PATH } from "./feed-query";
import { composerHref, ONBOARDING_PATH, quotationHref, rfqHref, VERIFICATION_PATH, type AccountPending } from "./links";

const LIVE = new Set(["published", "quotes_received", "shortlisted"]);

const linkClass =
  "rounded-sm font-semibold text-brand-orange-ink underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

type Notice = { tone: "success" | "error"; text: string } | null;

export function RfqDetailScreen({
  rfqId,
  canWrite,
  canQuote,
  canViewQuotations,
  feedRules,
  accountPending = false,
}: {
  rfqId: string;
  /** The company is `pending` (B-81): a 404 says why and links to the next step (UX-3). */
  accountPending?: AccountPending;
  canWrite: boolean;
  /** `supplier.quotations.write` (not in view-as): Quote Now and the lock note. */
  canQuote: boolean;
  /** `supplier.quotations.view`: the link to the company's existing quotation. */
  canViewQuotations: boolean;
  feedRules: boolean;
}) {
  const { res, reload, set } = useResource(() => getSupplierRfq(rfqId));
  const crumbs = (
    <Breadcrumbs
      items={[
        { label: "Dashboard", href: "/supplier" },
        { label: "RFQ Marketplace", href: FEED_PATH },
        { label: rfqId },
      ]}
    />
  );
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
      {crumbs}
      {res.state === "loading" ? (
        // The shared LoadingRegion (status + aria-busy + announced label) like the other M3 pages.
        <LoadingRegion label="Loading RFQ" data-testid="rfq-detail-loading">
          <SkeletonDetailPage />
        </LoadingRegion>
      ) : res.state === "error" ? (
        res.failure.status === 404 ? (
          <div data-testid="rfq-not-found">
            <EmptyState
              headingLevel={1}
              title="We couldn't find that RFQ"
              description={
                accountPending === "registration"
                  ? `${rfqId} isn't open to your company. Open RFQs are shown once your company has finished registration.`
                  : `${rfqId} isn't open to your company. It may have closed or been removed.`
              }
              action={
                accountPending === "registration" ? (
                  <Button asChild variant="secondary">
                    <Link href={ONBOARDING_PATH}>Finish registration</Link>
                  </Button>
                ) : (
                  <Button asChild variant="secondary">
                    <Link href={FEED_PATH}>Back to RFQ Marketplace</Link>
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <LoadFailure
            failure={res.failure}
            onRetry={() => void reload()}
            resource="this RFQ"
            next={rfqHref(rfqId)}
            exit={{ href: FEED_PATH, label: "Back to RFQ Marketplace" }}
          />
        )
      ) : (
        <RfqDetail
          rfq={res.data}
          onChange={set}
          canWrite={canWrite}
          canQuote={canQuote}
          canViewQuotations={canViewQuotations}
          feedRules={feedRules}
        />
      )}
    </div>
  );
}

function RfqDetail({
  rfq: r,
  onChange,
  canWrite,
  canQuote,
  canViewQuotations,
  feedRules,
}: {
  rfq: SupplierRfq;
  onChange: (r: SupplierRfq) => void;
  canWrite: boolean;
  canQuote: boolean;
  canViewQuotations: boolean;
  feedRules: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const response = RFQ_RESPONSE_STATUS[r.responseStatus] ?? RFQ_RESPONSE_STATUS.not_responded;
  const my = r.myQuotation ?? null;
  const lockText = r.quoteLock
    ? r.quoteLock.message || QUOTE_LOCK_TEXT[r.quoteLock.reason]
    : "You can't quote on this RFQ right now.";
  const verifyLink = !!r.quoteLock && QUOTE_LOCK_VERIFY_REASONS.includes(r.quoteLock.reason);
  const buyer = buyerSummaryParts(r.buyer);
  const destination =
    [r.destinationPort, countryLabel(r.destinationCountry)].filter(Boolean).join(", ") || null;

  const run = async (
    call: () => ReturnType<typeof saveRfq> | ReturnType<typeof dismissRfq>,
    ok: (data: unknown) => { patch: Partial<SupplierRfq>; text: string },
    what: string,
  ) => {
    setPending(true);
    const res = await call();
    setPending(false);
    if (res.ok) {
      const o = ok(res.data);
      onChange({ ...r, ...o.patch });
      setNotice({ tone: "success", text: o.text });
    } else {
      setNotice({ tone: "error", text: actionFailure(res, what) });
    }
  };

  const summary = [
    {
      label: "Quantity",
      value: `${r.quantity.toLocaleString("en-US")} ${r.unit}`,
    },
    {
      label: "Target price",
      value: r.targetUnitPrice ? (
        <>
          <Money
            amountMinor={r.targetUnitPrice.amountMinor}
            currency={r.targetUnitPrice.currency}
          />
          {` / ${r.unit}`}
        </>
      ) : null,
    },
    { label: "Frequency", value: r.frequency ? FREQUENCY_LABELS[r.frequency] : null },
    { label: "Incoterm", value: r.incoterm },
    { label: "Destination", value: destination },
    {
      label: "Shipping method",
      value: r.shippingMethod ? SHIPPING_METHOD_LABELS[r.shippingMethod] : null,
    },
    {
      label: "Payment preference",
      value: r.paymentPreference ? PAYMENT_PREFERENCE_LABELS[r.paymentPreference] : null,
    },
    {
      label: "Required by",
      value: r.requiredBy ? <DateText value={`${r.requiredBy}T00:00:00Z`} /> : null,
    },
    { label: "Quote deadline", value: <DateText value={r.deadline} /> },
    { label: "Posted", value: <DateText value={r.postedAt} /> },
    {
      label: "Quotes so far",
      value: r.quoteCount === 0 ? "No quotes yet" : String(r.quoteCount),
    },
  ];

  // No button that ends in a denial: Quote Now needs supplier.quotations.write, the quotation link its view key.
  const quoteAction = my ? (
    canViewQuotations ? (
      <Button asChild variant="primary">
        <Link href={quotationHref(my.id)} data-testid="rfq-detail-quotation">
          {r.responseStatus === "draft_quote" ? "Continue Draft" : "View Quotation"}
        </Link>
      </Button>
    ) : null
  ) : !canQuote ? null : r.quotable ? (
    <Button asChild variant="primary">
      <Link href={composerHref(r.id)} data-testid="rfq-detail-quote">
        Quote Now
      </Link>
    </Button>
  ) : (
    <Button
      variant="primary"
      iconLeft={<Lock aria-hidden="true" size={16} />}
      disabledReason={lockText}
      data-locked={r.quoteLock?.reason ?? "locked"}
      data-testid="rfq-detail-quote"
    >
      Quote Now
    </Button>
  );

  return (
    <div className="flex flex-col gap-6" data-testid="rfq-detail" data-rfq={r.id}>
      <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="t-h1 break-words text-ink">{r.title}</h1>
          <p className="t-small flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-muted">
            <RecordId id={r.id} />
            {r.category ? <span>{r.category.name}</span> : null}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <RfqStatusBadge status={r.status} data-testid="rfq-detail-status" />
            {r.invited ? (
              <Badge tone="info" icon={<MailCheck size={12} />}>
                Invited
              </Badge>
            ) : null}
            {r.visibility === "exporters_only" ? (
              <Badge tone="teal" icon={<BadgeCheck size={12} />}>
                Verified Exporters only
              </Badge>
            ) : null}
            {r.matching ? <Badge tone="neutral">Matches your categories</Badge> : null}
            <Badge tone={response.tone} dot data-testid="rfq-detail-response">
              {response.label}
              {my ? ` · ${my.id}${my.version > 1 ? ` v${my.version}` : ""}` : ""}
            </Badge>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 md:justify-end">
          {canWrite ? (
            <SaveToggle
              itemName={`${r.title} (${r.id})`}
              saved={r.saved}
              size="md"
              {...(pending ? { pending: true } : {})}
              onToggle={(next) =>
                void run(
                  () => saveRfq(r.id, next),
                  () => ({
                    patch: { saved: next },
                    text: next
                      ? `${r.id} was saved. Find it under Saved.`
                      : `${r.id} was removed from Saved.`,
                  }),
                  next ? "save this RFQ" : "remove it",
                )
              }
            />
          ) : null}
          {canWrite && !r.dismissed ? (
            <Button
              variant="ghost"
              iconLeft={<EyeOff aria-hidden="true" size={16} />}
              loading={pending}
              data-testid="rfq-detail-dismiss"
              onClick={() =>
                void run(
                  () => dismissRfq(r.id),
                  (d) => ({
                    patch: { dismissed: true },
                    text:
                      (d as { scope: string }).scope === "company"
                        ? `${r.id} is hidden for your company.`
                        : `${r.id} is hidden for you. Your teammates still see it.`,
                  }),
                  "hide this RFQ",
                )
              }
            >
              Not Interested
            </Button>
          ) : null}
          {quoteAction}
        </div>
      </header>

      <div aria-live="polite" data-testid="rfq-detail-notice">
        {notice ? (
          <InlineAlert tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.text}
          </InlineAlert>
        ) : null}
      </div>

      {r.dismissed ? (
        <InlineAlert
          tone="info"
          title="Marked as not interested"
          {...(feedRules && canWrite
            ? {
                action: (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={pending}
                    onClick={() =>
                      void run(
                        () => undoDismissRfq(r.id),
                        () => ({
                          patch: { dismissed: false },
                          text: `${r.id} shows in your RFQ feed again.`,
                        }),
                        "undo that",
                      )
                    }
                  >
                    Undo
                  </Button>
                ),
              }
            : {})}
        >
          This RFQ doesn&apos;t show in your RFQ feed.
        </InlineAlert>
      ) : null}

      {!r.quotable && !my && canQuote ? (
        <p
          role="note"
          className="t-body flex items-start gap-2 rounded-md border border-line bg-surface px-3 py-2 text-ink"
          data-testid="rfq-quote-lock"
        >
          <Lock aria-hidden="true" size={16} className="mt-1 shrink-0 text-ink-muted" />
          <span>
            {lockText}
            {verifyLink ? (
              <>
                {" "}
                <Link href={VERIFICATION_PATH} className={linkClass}>
                  Go to Verification
                </Link>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      {LIVE.has(r.status) ? <DeadlineCountdown until={r.deadline} /> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-3">
            <h2 className="t-h2 text-ink">Requirements</h2>
            {r.description ? (
              <div
                className="t-body break-words text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6"
                // Sanitised on the server (RFQ rich-text allow-list) and again here before rendering.
                dangerouslySetInnerHTML={{ __html: sanitiseRichTextHtml(r.description) }}
                data-testid="rfq-detail-description"
              />
            ) : (
              <p className="t-body text-ink-muted italic">No description given.</p>
            )}
            {r.packaging ? (
              <div>
                <h3 className="t-body-strong text-ink">Packaging</h3>
                <p className="t-body whitespace-pre-line text-ink">{r.packaging}</p>
              </div>
            ) : null}
            {r.certificationsRequired.length ? (
              <div>
                <h3 className="t-body-strong text-ink">Certifications required</h3>
                <p className="t-body text-ink">{r.certificationsRequired.join(", ")}</p>
              </div>
            ) : null}
            <div>
              <h3 className="t-body-strong text-ink">Sample</h3>
              <p className="t-body text-ink">
                {r.sampleRequired ? "Sample required" : "No sample required"}
              </p>
            </div>
            <div>
              <h3 className="t-body-strong text-ink">Attachments</h3>
              {r.attachments.length ? (
                <ul className="flex flex-col gap-1" data-testid="rfq-detail-attachments">
                  {r.attachments.map((f) => (
                    <li key={f.uploadId}>
                      <a
                        href={f.contentUrl}
                        className="t-body inline-flex items-center gap-1 rounded-sm break-all text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                      >
                        <Paperclip aria-hidden="true" size={14} className="shrink-0" />
                        {f.fileName}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="t-body text-ink-muted">No attachments.</p>
              )}
            </div>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <SummaryRail title="RFQ Summary" items={summary} sticky={false} />
          <Card className="flex flex-col gap-2" data-testid="rfq-detail-buyer">
            <h2 className="t-h3 text-ink">Buyer</h2>
            <p className="t-body text-ink">{buyer.length ? buyer.join(" · ") : "Not shared"}</p>
            <p className="t-small text-ink-muted">
              RFQs don&apos;t show the buyer&apos;s name or contact details.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function actionFailure(f: ApiFailure, what: string): string {
  if (f.status === 404)
    return "This RFQ is no longer open to your company. Reload to see where it stands.";
  if (f.status === 403 && f.message) return f.message;
  return describeFailure(f, what);
}
