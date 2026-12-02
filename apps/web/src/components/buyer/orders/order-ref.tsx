// The order created on accept (BQT-06), named on WF-017 RFQ detail, WF-018 compare, the quotation drawer, WF-019 inquiry
// detail and the buyer quotations list. While FF_RELEASE_M4_ORDERS is off it is plain text "ORD-… · Pending Supplier
// Acceptance" (CTO D2); once on (T4-36, ADR-007 §8 M4 amendment) the order id links to WF-026 `/buyer/orders/:id`,
// which every buyer role may view (`buyer.orders.view`), so the link never ends in a denial (M3 D4). Release switches
// are code-only (ADR-007 §8: `feature_flags` rows are ignored, the value is the same in every AppEnv), so the code
// default is read here directly; the first M5 task removes the switch and this constant with it.
import { defaultFlagValue } from "@tenzen/shared";
import { getStatus } from "@tenzen/ui";
import Link from "@/components/link";

/** FF_RELEASE_M4_ORDERS (code default, identical in every environment). */
export const ORDERS_LIVE = defaultFlagValue("FF_RELEASE_M4_ORDERS", "production");

export function orderHref(orderId: string): string {
  return `/buyer/orders/${encodeURIComponent(orderId)}`;
}

export function OrderRef({
  order,
  live = ORDERS_LIVE,
  testId,
}: {
  order: { id: string; status: string };
  /** FF_RELEASE_M4_ORDERS; defaults to the shipped code value. */
  live?: boolean;
  testId?: string;
}) {
  const label = getStatus("order", order.status).label;
  return (
    <>
      {"Order "}
      {live ? (
        <Link
          href={orderHref(order.id)}
          className="rounded-sm underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:inline-flex max-md:min-h-11 max-md:items-center"
          data-testid={testId ? `${testId}-link` : undefined}
        >
          {order.id}
        </Link>
      ) : (
        order.id
      )}
      {` · ${label}`}
    </>
  );
}
