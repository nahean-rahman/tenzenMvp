"use client";
// Shared pieces of the checkout steps (WF-021, WF-022): the order summary rail (no platform fee line, B-17; shipping
// 0 per agreed incoterm, CTO D6) and the state for an order that is no longer a Draft.
import { Button, InlineAlert, Money, OrderStatusBadge, SummaryRail } from "@tenzen/ui";
import Link from "@/components/link";
import type { BuyerOrder } from "./api";
import { addressLine, paymentTermsLabel, stepHref } from "./model";

export function OrderSummaryRail({
  order,
  showTerms = false,
}: {
  order: BuyerOrder;
  showTerms?: boolean;
}) {
  return (
    <SummaryRail
      title="Order Summary"
      items={[
        { label: "Supplier", value: order.supplier.name },
        {
          label: "Items",
          value: `${order.lines.length} ${order.lines.length === 1 ? "item" : "items"}`,
        },
        {
          label: "Subtotal",
          value: <Money amountMinor={order.subtotal.amountMinor} currency={order.currency} />,
        },
        {
          label: `Shipping${order.incoterm ? ` (${order.incoterm})` : ""}`,
          value: (
            <span>
              <Money amountMinor={order.shippingCost.amountMinor} currency={order.currency} />{" "}
              <span className="t-small text-ink-muted">per agreed incoterm</span>
            </span>
          ),
        },
        {
          label: "Ship to",
          value: order.shipTo
            ? `${order.shipTo.label ? `${order.shipTo.label}: ` : ""}${addressLine(order.shipTo)}`
            : null,
        },
        ...(showTerms
          ? [{ label: "Payment terms", value: paymentTermsLabel(order.paymentTermsCode) }]
          : []),
      ]}
      total={{
        label: "Total",
        value: <Money amountMinor={order.total.amountMinor} currency={order.currency} />,
      }}
      note="Orders are sent to the supplier for acceptance. Unaccepted orders auto-cancel after 5 days."
    />
  );
}

/** The order was placed (or cancelled) meanwhile: the checkout step no longer applies. */
export function NotADraft({ order }: { order: BuyerOrder }) {
  const placed = order.status !== "cancelled";
  return (
    <div data-testid="not-a-draft" className="flex flex-col gap-4">
      <InlineAlert
        tone="info"
        title={placed ? `${order.id} was already placed` : `${order.id} is no longer a Draft`}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={placed ? `/buyer/orders/${order.id}/confirmation` : stepHref("cart")}>
              {placed ? "View Confirmation" : "Back to Cart"}
            </Link>
          </Button>
        }
      >
        <span className="inline-flex flex-wrap items-center gap-2">
          Its status is
          <OrderStatusBadge status={order.status} effectiveStatus={order.effectiveStatus} />
        </span>
      </InlineAlert>
    </div>
  );
}
