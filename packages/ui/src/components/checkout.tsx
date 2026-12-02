import type { Currency } from "@tenzen/shared";
import { Trash2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import type { VerificationLevel } from "../status";
import { VerificationBadge } from "./badge";
import { Button } from "./button";
import { DefaultLink, type LinkComponent } from "./link";
import { Money, RecordId } from "./misc";
import { OrderLinesTable, type OrderLineView } from "./order-lines";
import { Stepper } from "./stepper";

/** WF-020 → WF-021 → WF-022 (D-01 tracking only; one route `/buyer/orders/new`, three steps). */
export const CHECKOUT_STEPS = [
  { id: "cart", label: "Cart" },
  { id: "review", label: "Review & shipping" },
  { id: "confirm", label: "Payment & confirm" },
] as const;
export type CheckoutStepId = (typeof CHECKOUT_STEPS)[number]["id"];

export interface CheckoutStepperProps {
  /** The current step id (from `?step=`). */
  current: CheckoutStepId;
  /** Lets completed steps go back (the screen keeps its unsaved-changes guard). */
  onStepSelect?: (id: CheckoutStepId) => void;
  className?: string;
}

/**
 * Checkout progress (spec 02 stepper: numbered, orange current, success done). Below 768 px it collapses to
 * "Step 2 of 3 · Review & shipping" so the form stays above the fold. Completed steps are buttons only when
 * `onStepSelect` is given.
 */
export function CheckoutStepper({ current, onStepSelect, className }: CheckoutStepperProps) {
  const index = Math.max(
    0,
    CHECKOUT_STEPS.findIndex((s) => s.id === current),
  );
  return (
    <Stepper
      steps={CHECKOUT_STEPS}
      current={index}
      mobile="compact"
      {...(onStepSelect
        ? { onStepSelect: (i: number) => onStepSelect(CHECKOUT_STEPS[i]!.id) }
        : {})}
      {...(className ? { className } : {})}
    />
  );
}

export interface SupplierDraftCardProps {
  /** The Draft order (D6: each supplier's Draft acts as the cart). */
  orderId: string;
  supplier: { name: string; href?: string | null; verificationLevel?: VerificationLevel | null };
  lines: readonly OrderLineView[];
  currency: Currency;
  /** Server subtotal (minor units); computed from the lines when omitted. */
  subtotalMinor?: bigint | number | string | null;
  /** Facts under the supplier ("Ships from Chattogram · Lead time 25–30 days"). */
  meta?: ReactNode;
  /** See OrderLinesTable `moqMode` (FF_DIRECT_ORDER_MOQ_CHECK). */
  moqMode?: "warning" | "blocking";
  /** "Move to RFQ" link for below-MOQ lines (RFQ-01 prefill). */
  moveToRfqHref?: string | null;
  /** WF-020 quantity edit control per line. */
  renderQuantity?: (line: OrderLineView) => ReactNode;
  /** Removes one line ("Remove Natural Jute Shopping Bag"). */
  onRemoveLine?: (line: OrderLineView) => void;
  /** Deletes the whole Draft (ORD-04, the screen confirms first). */
  onDelete?: () => void;
  /** Footer actions, e.g. the screen's "Checkout Rupsha Jute Mills" (keep at most one primary per region). */
  actions?: ReactNode;
  /** Busy while a quantity or remove call runs (the card is aria-busy, controls stay as the screen renders them). */
  busy?: boolean;
  /** Inline alert for a failed edit (e.g. a 409 the screen turned into a message). */
  error?: ReactNode;
  headingLevel?: 2 | 3;
  linkComponent?: LinkComponent;
  className?: string;
}

/**
 * A supplier-grouped Draft order on the cart step (WF-020, CTO D6): supplier with verification badge, the lines with
 * MOQ warnings, subtotal, and the card's actions. No platform fee line (B-17) and no orange fill: the page's single
 * "Checkout" action owns the orange budget.
 */
export function SupplierDraftCard({
  orderId,
  supplier,
  lines,
  currency,
  subtotalMinor,
  meta,
  moqMode = "warning",
  moveToRfqHref,
  renderQuantity,
  onRemoveLine,
  onDelete,
  actions,
  busy,
  error,
  headingLevel = 2,
  linkComponent: Link = DefaultLink,
  className,
}: SupplierDraftCardProps) {
  const H = `h${headingLevel}` as "h2";
  const hId = `draft-${orderId}-h`;
  const below = lines.filter((l) => l.belowMoq).length;
  const subtotal =
    subtotalMinor !== undefined && subtotalMinor !== null
      ? BigInt(subtotalMinor)
      : lines.reduce((s, l) => s + BigInt(l.lineTotalMinor), 0n);
  return (
    <section
      aria-labelledby={hId}
      aria-busy={busy || undefined}
      className={cn(
        "flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 @container md:p-5",
        className,
      )}
      data-testid="supplier-draft-card"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <H id={hId} className="t-h3 text-ink [overflow-wrap:anywhere]">
              {supplier.href ? (
                <Link href={supplier.href} className="underline-offset-2 hover:underline">
                  {supplier.name}
                </Link>
              ) : (
                supplier.name
              )}
            </H>
            {supplier.verificationLevel ? (
              <VerificationBadge level={supplier.verificationLevel} />
            ) : null}
          </div>
          {meta ? <p className="t-small text-ink-muted">{meta}</p> : null}
        </div>
        <p className="t-small text-ink-muted">
          Draft <RecordId id={orderId} />
        </p>
      </header>
      {error ? (
        <p
          role="alert"
          className="t-body rounded-md border-l-4 border-error bg-error-tint px-3 py-2 text-ink"
        >
          {error}
        </p>
      ) : null}
      <OrderLinesTable
        lines={lines}
        currency={currency}
        label={`Items from ${supplier.name}`}
        showTotals={false}
        moqMode={moqMode}
        linkComponent={Link}
        {...(renderQuantity ? { renderQuantity } : {})}
        {...(onRemoveLine
          ? {
              renderActions: (l: OrderLineView) => (
                <Button
                  variant="ghost"
                  size="sm"
                  iconLeft={<Trash2 aria-hidden="true" size={14} />}
                  onClick={() => onRemoveLine(l)}
                  disabled={busy}
                  aria-label={`Remove ${l.name}`}
                >
                  Remove
                </Button>
              ),
            }
          : {})}
      />
      {below > 0 ? (
        <div
          className={cn(
            "flex flex-col gap-2 rounded-md border-l-4 px-3 py-2 @2xl:flex-row @2xl:items-center @2xl:justify-between",
            moqMode === "blocking"
              ? "border-error bg-error-tint"
              : "border-caution bg-caution-tint",
          )}
          data-testid="draft-moq-notice"
        >
          <p className="t-body flex items-start gap-2 text-ink">
            <TriangleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
            <span>
              {below === 1 ? "1 item is" : `${below} items are`} below the supplier&apos;s minimum
              order quantity.{" "}
              {moqMode === "blocking"
                ? "Increase the quantity to check out this supplier"
                : "You can still check out; the supplier decides"}
              {moveToRfqHref ? ", or move it to an RFQ." : "."}
            </span>
          </p>
          {moveToRfqHref ? (
            <Button asChild variant="outline" size="sm" className="self-start @2xl:self-auto">
              <Link href={moveToRfqHref}>Move to RFQ</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      <footer className="flex flex-col gap-3 border-t border-line pt-4 @2xl:flex-row @2xl:items-center @2xl:justify-between">
        <p className="t-body text-ink-muted">
          Subtotal{" "}
          <Money amountMinor={subtotal} currency={currency} className="t-body-strong text-ink" />
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {onDelete ? (
            <Button variant="ghost" onClick={onDelete} disabled={busy}>
              Delete Draft
            </Button>
          ) : null}
          {actions}
        </div>
      </footer>
    </section>
  );
}
