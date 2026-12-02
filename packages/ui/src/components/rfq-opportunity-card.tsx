"use client";
import { BadgeCheck, EyeOff, Lock, MailCheck, Users } from "lucide-react";
import { useId } from "react";
import { formatMoney, type Currency } from "@tenzen/shared";
import { cn } from "../cn";
import { formatQuantity } from "../lib/discovery";
import {
  QUOTE_LOCK_TEXT,
  QUOTE_LOCK_VERIFY_REASONS,
  RFQ_RESPONSE_STATUS,
  buyerSummaryParts,
  countryName,
  type RfqBuyerSummaryLike,
  type RfqQuoteLockReason,
  type RfqResponseStatus,
} from "../lib/messaging";
import { Badge, StatusBadge } from "./badge";
import { Button } from "./button";
import { Card } from "./card";
import { SaveToggle } from "./discovery-cards";
import { DefaultLink, type LinkComponent } from "./link";
import { Skeleton } from "./skeleton";
import { DeadlineCountdown } from "./validity";
import { focusRing } from "./ui-classes";

/** components/schemas/SupplierRfqCard (the fields the card shows). */
export interface RfqOpportunity {
  id: string;
  status: string;
  title: string;
  category?: { name: string } | null;
  quantity: number;
  unit: string;
  destinationCountry?: string | null;
  destinationPort?: string | null;
  targetUnitPrice?: { amountMinor: number | bigint; currency: Currency } | null;
  /** ISO date-time (the API resolves the deadline instant). */
  deadline: string;
  postedAt: string;
  quoteCount: number;
  /** BR-RFQ-13: summary only. The type has no name, email, phone or website field. */
  buyer: RfqBuyerSummaryLike;
  visibility: "all_verified" | "exporters_only" | "invited";
  invited: boolean;
  matching: boolean;
  saved: boolean;
  dismissed: boolean;
  certificationsRequired?: readonly string[];
  responseStatus: RfqResponseStatus;
  myQuotation?: { id: string; status: string; version: number; shortlisted?: boolean } | null;
  /** RFQ_QUOTABLE for the caller's company (BR-VER-13). */
  quotable: boolean;
  quoteLock?: { reason: RfqQuoteLockReason; message?: string } | null;
}

export interface RfqOpportunityCardProps {
  rfq: RfqOpportunity;
  /** RFQ detail (`/supplier/rfqs/:id`). */
  href: string;
  /**
   * Quotation composer for this RFQ (`/supplier/quotations/new?rfq=…`). Omit for a member who can't write quotations
   * (`supplier.quotations.write`): the card then shows no Quote Now, no lock note and no button that would end in a
   * denial; an existing quotation still links through `quotationHref`.
   */
  quoteHref?: string;
  /** Existing quotation (`/supplier/quotations/:id`), used when `myQuotation` is set. */
  quotationHref?: (quotationId: string) => string;
  /** Verification Center link shown with verification locks. */
  verificationHref?: string;
  onToggleSave?: (next: boolean) => void;
  savePending?: boolean;
  /** "Not interested" (SRFQ dismiss). Omit to hide. */
  onDismiss?: () => void;
  /** Undo for a dismissed card. */
  onRestore?: () => void;
  now?: Date | number;
  headingLevel?: 2 | 3 | 4;
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * Supplier RFQ opportunity (WF-046, 05 §8). Shows the requirement, quantity, target price, destination, deadline
 * countdown, "n quotes so far", the buyer **summary only** (country, business type, member since, email verified;
 * never a name or contact, BR-RFQ-13), invited / exporters-only badges, the company's response status, Save and
 * Not interested. When the company can't quote (BR-VER-13) "Quote Now" is replaced by a locked button and the
 * reason in visible text, linked by `aria-describedby`.
 */
export function RfqOpportunityCard({
  rfq,
  href,
  quoteHref,
  quotationHref,
  verificationHref,
  onToggleSave,
  savePending,
  onDismiss,
  onRestore,
  now,
  headingLevel = 3,
  linkComponent: L = DefaultLink,
  className,
}: RfqOpportunityCardProps) {
  const uid = useId();
  const H = `h${headingLevel}` as const;
  const response = RFQ_RESPONSE_STATUS[rfq.responseStatus] ?? RFQ_RESPONSE_STATUS.not_responded;
  const buyer = buyerSummaryParts(rfq.buyer);
  const destination = [rfq.destinationPort, countryName(rfq.destinationCountry ?? null)]
    .filter(Boolean)
    .join(", ");
  const lockText = rfq.quoteLock
    ? rfq.quoteLock.message || QUOTE_LOCK_TEXT[rfq.quoteLock.reason]
    : "You can't quote on this RFQ right now.";
  const verifyLink =
    verificationHref && rfq.quoteLock && QUOTE_LOCK_VERIFY_REASONS.includes(rfq.quoteLock.reason);
  const my = rfq.myQuotation;

  if (rfq.dismissed) {
    return (
      <Card
        tone="raised"
        className={cn("flex flex-wrap items-center justify-between gap-3 p-4", className)}
      >
        <p className="t-body inline-flex items-center gap-2 text-ink-muted">
          <EyeOff aria-hidden="true" size={16} />
          <span>
            <span className="font-semibold text-ink">{rfq.title}</span> is hidden as not interested.
          </span>
        </p>
        {onRestore ? (
          <Button variant="outline" size="sm" onClick={onRestore}>
            Undo
          </Button>
        ) : null}
      </Card>
    );
  }

  return (
    <Card
      as="article"
      tone="raised"
      aria-labelledby={`${uid}-title`}
      data-rfq={rfq.id}
      data-quotable={rfq.quotable ? "true" : "false"}
      className={cn("flex min-w-0 flex-col gap-4 p-4 md:p-5", className)}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <H id={`${uid}-title`} className="t-h4 min-w-0 break-words text-ink">
            <L href={href} className={cn("rounded-sm hover:underline", focusRing)}>
              {rfq.title}
            </L>
          </H>
          <p className="t-small flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
            <span className="t-mono-id text-ink">{rfq.id}</span>
            {rfq.category ? <span>{rfq.category.name}</span> : null}
          </p>
        </div>
        {onToggleSave ? (
          <SaveToggle
            itemName={`${rfq.title} (${rfq.id})`}
            saved={rfq.saved}
            onToggle={onToggleSave}
            {...(savePending ? { pending: true } : {})}
          />
        ) : null}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {rfq.status !== "published" ? <StatusBadge domain="rfq" status={rfq.status} /> : null}
        {rfq.invited ? (
          <Badge tone="info" icon={<MailCheck size={12} />}>
            Invited
          </Badge>
        ) : null}
        {rfq.visibility === "exporters_only" ? (
          <Badge tone="teal" icon={<BadgeCheck size={12} />}>
            Verified Exporters only
          </Badge>
        ) : null}
        {rfq.matching ? <Badge tone="neutral">Matches your categories</Badge> : null}
        <Badge tone={response.tone} dot data-response={rfq.responseStatus}>
          {response.label}
          {my ? ` · ${my.id}${my.version > 1 ? ` v${my.version}` : ""}` : ""}
        </Badge>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="t-label-caps text-ink-muted uppercase">Quantity</dt>
          <dd className="t-body-strong text-ink">{formatQuantity(rfq.quantity, rfq.unit)}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="t-label-caps text-ink-muted uppercase">Target price</dt>
          <dd className="t-body-strong text-ink">
            {rfq.targetUnitPrice ? (
              formatMoney(rfq.targetUnitPrice)
            ) : (
              <>
                <span aria-hidden="true">—</span>
                <span className="sr-only">Not given</span>
              </>
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="t-label-caps text-ink-muted uppercase">Destination</dt>
          <dd className="t-body-strong break-words text-ink">
            {destination || (
              <>
                <span aria-hidden="true">—</span>
                <span className="sr-only">Not given</span>
              </>
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="t-label-caps text-ink-muted uppercase">Quotes</dt>
          <dd className="t-body-strong inline-flex items-center gap-1 text-ink">
            <Users aria-hidden="true" size={14} />
            {rfq.quoteCount === 0
              ? "No quotes yet"
              : `${rfq.quoteCount} ${rfq.quoteCount === 1 ? "quote" : "quotes"} so far`}
          </dd>
        </div>
      </dl>

      <DeadlineCountdown until={rfq.deadline} {...(now !== undefined ? { now } : {})} />

      <div className="flex flex-col gap-1">
        <p className="t-small text-ink-muted">
          <span className="font-semibold text-ink">Buyer:</span>{" "}
          {buyer.length ? buyer.join(" · ") : "Details shared after you quote"}
        </p>
        {rfq.certificationsRequired?.length ? (
          <p className="t-small text-ink-muted">
            <span className="font-semibold text-ink">Certifications:</span>{" "}
            {rfq.certificationsRequired.join(", ")}
          </p>
        ) : null}
      </div>

      {!rfq.quotable && !my && quoteHref ? (
        <p
          role="note"
          className="t-small flex items-start gap-2 rounded-md border border-line bg-surface px-3 py-2 text-ink"
        >
          <Lock aria-hidden="true" size={14} className="mt-0.5 shrink-0 text-ink-muted" />
          <span>
            {lockText}
            {verifyLink ? (
              <>
                {" "}
                <L
                  href={verificationHref!}
                  className={cn(
                    "rounded-sm font-semibold text-brand-orange-ink underline",
                    focusRing,
                  )}
                >
                  Go to Verification
                </L>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 md:flex-row md:items-center md:justify-end">
        {onDismiss ? (
          <Button
            variant="ghost"
            onClick={onDismiss}
            iconLeft={<EyeOff aria-hidden="true" size={16} />}
          >
            Not Interested
          </Button>
        ) : null}
        {/* WF-046 draws the card action as `tz-btn-outline-brand`: a repeated action stays within the spec 02 orange
            budget (one solid orange button per view region; the RFQ detail page keeps the solid Submit); "View Quote" is
            `tz-btn-secondary`. UX-2. */}
        <Button asChild variant="outline">
          <L href={href} aria-label={`View RFQ ${rfq.id}`}>
            View RFQ
          </L>
        </Button>
        {my ? (
          quotationHref || quoteHref ? (
            <Button asChild variant="secondary">
              <L href={quotationHref ? quotationHref(my.id) : quoteHref!}>
                {rfq.responseStatus === "draft_quote" ? "Continue Draft" : "View Quotation"}
              </L>
            </Button>
          ) : null
        ) : !quoteHref ? null : rfq.quotable ? (
          <Button asChild variant="outline-brand">
            <L href={quoteHref} aria-label={`Quote Now on ${rfq.id}`}>
              Quote Now
            </L>
          </Button>
        ) : (
          <Button
            variant="outline-brand"
            iconLeft={<Lock aria-hidden="true" size={16} />}
            disabledReason={lockText}
            data-locked={rfq.quoteLock?.reason ?? "locked"}
          >
            Quote Now
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Loading placeholder with the card's footprint. */
export function RfqOpportunityCardSkeleton() {
  return (
    <Card tone="raised" aria-hidden="true" className="flex flex-col gap-4 p-4 md:p-5">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-3 w-1/3" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-9" />
        ))}
      </div>
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="ml-auto h-10 w-32" />
    </Card>
  );
}
