// The order created on accept (BQT-06), named on WF-017 RFQ detail, WF-018 compare, the quotation drawer, WF-019 inquiry
// detail and the buyer quotations list. The order id links to WF-026 `/buyer/orders/:id`, which every buyer role may
// view (`buyer.orders.view`), so the link never ends in a denial (M3 D4). The link is unconditional since the M4 orders
// release switch was removed (T5-00, M5 scope §9 D1).
import { getStatus } from "@tenzen/ui";
import Link from "@/components/link";

export function orderHref(orderId: string): string {
  return `/buyer/orders/${encodeURIComponent(orderId)}`;
}

export function OrderRef({ order, testId }: { order: { id: string; status: string }; testId?: string }) {
  const label = getStatus("order", order.status).label;
  return (
    <>
      {"Order "}
      <Link
        href={orderHref(order.id)}
        className="rounded-sm underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:inline-flex max-md:min-h-11 max-md:items-center"
        data-testid={testId ? `${testId}-link` : undefined}
      >
        {order.id}
      </Link>
      {` · ${label}`}
    </>
  );
}
