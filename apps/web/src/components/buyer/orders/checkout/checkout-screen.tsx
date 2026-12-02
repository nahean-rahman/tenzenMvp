"use client";
// `/buyer/orders/new` step shell (WF-020 → WF-021 → WF-022; D-01 tracking only, CTO D6): one route, three steps chosen
// by `?step=` (cart by default / `?from=cart`), each later step for one supplier's Draft (`&order=ORD-…`).
import { Breadcrumbs, CheckoutStepper } from "@tenzen/ui";
import Link from "@/components/link";
import { CartStep } from "./cart-step";
import { ConfirmStep } from "./confirm-step";
import { ReviewStep } from "./review-step";
import { stepHref, type CheckoutStep } from "./model";

const HEADINGS: Record<CheckoutStep, { title: string; lead: string }> = {
  cart: { title: "Cart", lead: "Your Draft orders, one per supplier." },
  review: { title: "Checkout", lead: "Review the items and choose how the goods ship." },
  confirm: { title: "Checkout", lead: "Choose payment terms and confirm the order." },
};

export function CheckoutScreen({
  step,
  orderId,
  canPlace,
  readOnlyReason,
  moqBlocking,
}: {
  step: CheckoutStep;
  orderId: string | null;
  canPlace: boolean;
  readOnlyReason: string | null;
  moqBlocking: boolean;
}) {
  const h = HEADINGS[step];
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="checkout"
      data-step={step}
    >
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Dashboard", href: "/buyer" },
          ...(step === "cart"
            ? [{ label: "Cart" }]
            : [{ label: "Cart", href: stepHref("cart") }, { label: "Checkout" }]),
        ]}
      />
      <header className="flex flex-col gap-1">
        <h1 className="t-h1 text-ink">{h.title}</h1>
        <p className="t-body-lg text-ink-muted">{h.lead}</p>
      </header>
      {/* Progress only: each step's own Back button goes back through its unsaved-changes guard (T4-15). */}
      <CheckoutStepper current={step} />
      {step === "cart" || !orderId ? (
        <CartStep canPlace={canPlace} readOnlyReason={readOnlyReason} moqBlocking={moqBlocking} />
      ) : step === "review" ? (
        <ReviewStep key={orderId} orderId={orderId} />
      ) : (
        <ConfirmStep key={orderId} orderId={orderId} />
      )}
    </div>
  );
}
