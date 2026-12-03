"use client";
// "Request order" (D-01 label for the wireframes' "Buy Now"; ORD-01, CTO D6) on WF-004 search cards, WF-006 / WF-007
// product detail and WF-019 inquiry thread. Shown only while FF_RELEASE_M4_ORDERS is on (ADR-007 §8; the caller
// decides). The click adds the product to the buyer company's Draft order for that supplier (the cart, created when
// none exists) at the product's MOQ (else 1; the quantity is edited in the cart, MOQ is a warning only while B-40 is
// off) and opens the cart (WF-020). Guests sign in first and come back to the page (BR-AUTH-16); a signed-in caller
// without `buyer.orders.place` (Viewer, supplier-only, staff, read-only "view as") or the product's own supplier
// sees the action disabled with the reason. ORD-01 checks the same on the server.
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { useToast, type CardAction } from "@tenzen/ui";
import { ORDER_REASONS, type ActionViewer } from "@/components/inquiry/viewer";
import { describeFailure } from "@/components/shell/api-failure";
import { requestOrder } from "./request-order-api";

export const REQUEST_ORDER_LABEL = "Request order";
export const CART_HREF = "/buyer/orders/new?from=cart";

export interface RequestOrderTarget {
  /** SUP- id. */
  supplierId: string;
  /** PRD- id. */
  productId: string;
  /** Starting quantity (the product's MOQ when known). */
  quantity?: number | null;
}

function signInHref(): string {
  const here = `${window.location.pathname}${window.location.search}`;
  return `/auth/sign-in?next=${encodeURIComponent(here)}`;
}

export function useRequestOrder(target: RequestOrderTarget, viewer: ActionViewer): CardAction {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, setPending] = useState(false);
  // One Idempotency-Key per target, so a double click or a retry after a lost answer never adds the line twice.
  const key = useRef<{ fp: string; key: string } | null>(null);
  const fp = `${target.supplierId}|${target.productId}|${target.quantity ?? ""}`;

  const run = useCallback(async () => {
    if (pending) return;
    if (viewer.kind === "guest") {
      router.push(signInHref());
      return;
    }
    if (viewer.kind !== "allowed") return;
    if (key.current?.fp !== fp) key.current = { fp, key: crypto.randomUUID() };
    setPending(true);
    const quantity = target.quantity && target.quantity > 0 ? Math.ceil(target.quantity) : 1;
    const r = await requestOrder(
      { supplierId: target.supplierId, lines: [{ productId: target.productId, quantity }] },
      key.current.key,
    );
    if (r.ok) {
      key.current = null;
      router.push(CART_HREF);
      return;
    }
    setPending(false);
    if (r.status === 401) {
      router.push(signInHref());
      return;
    }
    toast({
      tone: "error",
      title: "We couldn't add this product to your order",
      description: describeFailure(r, "add"),
    });
  }, [pending, viewer, fp, target, router, toast]);

  const disabledReason =
    viewer.kind === "denied"
      ? viewer.reason
      : viewer.kind === "allowed" && viewer.ownSupplierIds.includes(target.supplierId)
        ? ORDER_REASONS.ownCompany
        : null;
  return {
    label: REQUEST_ORDER_LABEL,
    onClick: () => void run(),
    loading: pending,
    ...(disabledReason ? { disabledReason } : {}),
  };
}
