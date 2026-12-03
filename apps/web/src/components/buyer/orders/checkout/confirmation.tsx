"use client";
// WF-023 `/buyer/orders/:id/confirmation` (ORD-06): the placed order, its items and the next steps (the supplier
// accepts within 5 days, pay per the agreed terms, production and shipment, confirm delivery; BR-ORD-05/16). No
// "Download Receipt" (B-19, FF_PAYMENT_RECEIPTS off). "Continue Shopping" → `/search`. Every buyer role may read it.
import { CheckCircle2, XCircle } from "lucide-react";
import {
  Breadcrumbs,
  Button,
  DateText,
  InlineAlert,
  OrderDeadline,
  OrderLinesTable,
  OrderStatusBadge,
  RecordId,
} from "@tenzen/ui";
import { useEffect, useRef, type ReactNode } from "react";
import Link from "@/components/link";
import { focusAfter } from "@/lib/focus-after";
import { LoadFailure, PageSkeleton, useResource } from "@/components/supplier/states";
import { getOrder, type BuyerOrder } from "./api";
import { lineView, paymentTermsLabel, stepHref } from "./model";

export function OrderConfirmation({ orderId }: { orderId: string }) {
  const { res, reload } = useResource(() => getOrder(orderId));
  const root = useRef<HTMLDivElement>(null);
  // A11Y-02 (T4-43): Place Order navigates here; focus moves from <body> to the page heading once it renders.
  const shown = res.state === "ready";
  useEffect(() => {
    if (shown) focusAfter(() => root.current?.querySelector("h1"));
  }, [shown]);
  return (
    <div
      ref={root}
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="order-confirmation"
    >
      <Breadcrumbs
        linkComponent={Link}
        items={[{ label: "Dashboard", href: "/buyer" }, { label: "Order placed" }]}
      />
      {res.state === "loading" ? (
        <PageSkeleton label="Loading your order" cards={2} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource={res.failure.status === 404 ? `order ${orderId}` : "your order"}
          next={`/buyer/orders/${orderId}/confirmation`}
          exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
        />
      ) : res.data.status === "draft" ? (
        <NotPlaced order={res.data} />
      ) : (
        <Placed order={res.data} />
      )}
    </div>
  );
}

function NotPlaced({ order }: { order: BuyerOrder }) {
  return (
    <div className="flex flex-col gap-4" data-testid="confirmation-draft">
      <h1 className="t-h1 text-ink">Order not placed yet</h1>
      <InlineAlert
        tone="info"
        title={`${order.id} is still a Draft`}
        action={
          <Button asChild variant="primary" size="sm">
            <Link href={stepHref("review", order.id)}>Continue Checkout</Link>
          </Button>
        }
      >
        Finish the checkout to send it to {order.supplier.name}.
      </InlineAlert>
    </div>
  );
}

type Step = { title: string; detail: ReactNode; state: "done" | "current" | "next" };

function Placed({ order }: { order: BuyerOrder }) {
  const pending = order.effectiveStatus === "pending_supplier_acceptance";
  // UX-8 (T4-43): an order that is no longer going ahead says so instead of "Order placed".
  const ended =
    order.effectiveStatus === "cancelled" || order.effectiveStatus === "rejected"
      ? order.effectiveStatus
      : null;
  const lateCancel = ended === "cancelled" && order.status === "pending_supplier_acceptance";
  const terms = paymentTermsLabel(order.paymentTermsCode) ?? order.paymentTerms ?? null;
  const steps: Step[] = [
    {
      title: "Order placed",
      detail: order.submittedAt ? <DateText value={order.submittedAt} /> : null,
      state: "done",
    },
    {
      title: "Supplier accepts (within 5 days)",
      detail:
        pending && order.acceptanceDeadline ? (
          <OrderDeadline kind="auto_cancel" at={order.acceptanceDeadline} variant="inline" />
        ) : (
          "If the supplier doesn't accept in time, the order is cancelled automatically."
        ),
      state: pending ? "current" : order.acceptedAt ? "done" : "next",
    },
    {
      title: "Pay per agreed terms",
      detail: terms
        ? `${terms}: pay the supplier directly once they accept. Tenzen tracks the payment status.`
        : "Pay the supplier directly once they accept. Tenzen tracks the payment status.",
      state: "next",
    },
    {
      title: "Production & shipment",
      detail: "The supplier prepares the goods and shares the shipment tracking.",
      state: "next",
    },
    {
      title: "Confirm delivery",
      detail: "Confirm when the goods arrive. Delivery auto-confirms 7 days after it is delivered.",
      state: "next",
    },
  ];
  return (
    <>
      <header className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 md:flex-row md:items-start md:justify-between md:p-6">
        <div className="flex min-w-0 items-start gap-3">
          {ended ? (
            <XCircle aria-hidden="true" size={28} className="mt-1 shrink-0 text-ink-muted" />
          ) : (
            <CheckCircle2
              aria-hidden="true"
              size={28}
              className="mt-1 shrink-0 text-success-strong"
            />
          )}
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="t-h1 text-ink" data-testid="confirmation-title">
              {ended === "rejected" ? "Order rejected" : ended ? "Order cancelled" : "Order placed"}
            </h1>
            <p
              className="t-body-lg text-ink-muted [overflow-wrap:anywhere]"
              data-testid="confirmation-lead"
            >
              <RecordId id={order.id} />{" "}
              {ended === "rejected"
                ? `was rejected by ${order.supplier.name}.`
                : lateCancel
                  ? `was cancelled because ${order.supplier.name} didn't accept it in time.`
                  : ended
                    ? "was cancelled."
                    : pending
                      ? `was sent to ${order.supplier.name}. You'll be notified when they accept it.`
                      : `was sent to ${order.supplier.name}.`}
            </p>
            <div className="flex flex-wrap items-center gap-2" data-testid="confirmation-status">
              <RecordId id={order.id} />
              <OrderStatusBadge
                status={order.status}
                effectiveStatus={order.effectiveStatus}
                hasOpenDispute={order.hasOpenDispute}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-2 md:flex-row md:shrink-0">
          <Button asChild variant="primary">
            <Link href={`/buyer/orders/${order.id}`} data-testid="view-order">
              View Order
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/search" data-testid="continue-shopping">
              Continue Shopping
            </Link>
          </Button>
        </div>
      </header>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section
          aria-labelledby="confirmation-items-h"
          className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
        >
          <h2 id="confirmation-items-h" className="t-h3 text-ink">
            Items
          </h2>
          <OrderLinesTable
            lines={order.lines.map(lineView)}
            currency={order.currency}
            label={`Items in ${order.id}`}
            subtotalMinor={order.subtotal.amountMinor}
            totalMinor={order.total.amountMinor}
            shippingMinor={order.shippingCost.amountMinor}
            shippingNote="per agreed incoterm"
            linkComponent={Link}
          />
        </section>
        {ended ? null : (
          <section
            aria-labelledby="confirmation-next-h"
            className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
          >
            <h2 id="confirmation-next-h" className="t-h3 text-ink">
              Next Steps
            </h2>
            <ol className="flex flex-col gap-4" data-testid="next-steps">
              {steps.map((s, i) => (
                <li
                  key={s.title}
                  className="flex gap-3"
                  {...(s.state === "current" ? { "aria-current": "step" as const } : {})}
                  data-state={s.state}
                >
                  <span
                    aria-hidden="true"
                    className={
                      s.state === "done"
                        ? "t-small flex size-6 shrink-0 items-center justify-center rounded-pill bg-success-strong text-on-brand"
                        : s.state === "current"
                          ? "t-small flex size-6 shrink-0 items-center justify-center rounded-pill bg-ink text-on-night"
                          : "t-small flex size-6 shrink-0 items-center justify-center rounded-pill border border-line-strong text-ink-muted"
                    }
                  >
                    {i + 1}
                  </span>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="t-body-strong text-ink">
                      {s.title}
                      {s.state === "current" ? (
                        <span className="t-small ml-2 font-normal text-ink-muted">(current)</span>
                      ) : s.state === "done" ? (
                        <span className="sr-only"> (done)</span>
                      ) : null}
                    </span>
                    {s.detail ? <div className="t-small text-ink-muted">{s.detail}</div> : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </>
  );
}
