"use client";
// A "Request order" button (ORD-01, CTO D6) for screens that render it outside a product card or the product page's
// buy box, e.g. the WF-019 inquiry thread header ("Buy Now" in the wireframe, D-01 label). Behaviour: useRequestOrder.
import { PackagePlus } from "lucide-react";
import { Button } from "@tenzen/ui";
import type { ActionViewer } from "@/components/inquiry/viewer";
import { useRequestOrder, type RequestOrderTarget } from "./request-order";

export function RequestOrderButton({
  target,
  viewer,
  testId,
}: {
  target: RequestOrderTarget;
  viewer: ActionViewer;
  testId?: string;
}) {
  const order = useRequestOrder(target, viewer);
  return (
    <Button
      variant="outline"
      onClick={order.onClick}
      loading={order.loading ?? false}
      {...(order.disabledReason ? { disabledReason: order.disabledReason } : {})}
      iconLeft={<PackagePlus aria-hidden="true" size={18} />}
      data-testid={testId}
    >
      {order.label}
    </Button>
  );
}
