"use client";
// WF-022 confirm step (`/buyer/orders/new?step=confirm&order=ORD-…`): payment terms from the BR-PAY-10 values,
// instructions only (D-01, D-24: Tenzen takes no payment; no supplier bank-details line, BR-FIN-21 rejected), the
// order review, and "Place Order" = ORD-02 (terms, if changed) then ORD-03 submit → Pending Supplier Acceptance with
// a 5-day acceptance deadline (BR-ORD-03/05). Success opens the confirmation (WF-023). Guarded (incl. Back, T4-15).
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  ConflictBanner,
  FormField,
  InlineAlert,
  OrderLinesTable,
  RadioGroup,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import Link from "@/components/link";
import { LoadFailure, PageSkeleton, useResource } from "@/components/supplier/states";
import {
  describeFailure,
  getOrder,
  submitDraft,
  updateDraft,
  type ApiFailure,
  type BuyerOrder,
} from "./api";
import { NotADraft, OrderSummaryRail } from "./parts";
import {
  PAYMENT_TERMS_OPTIONS,
  addressLine,
  lineView,
  stepHref,
  type PaymentTermsCode,
} from "./model";

const FIELD_NAMES: Record<string, string> = {
  shipTo: "ship-to address",
  shipToAddressId: "ship-to address",
  incoterm: "incoterm",
  paymentTerms: "payment terms",
  lines: "items",
};

/** 422 `requirements_not_met` names the missing fields in `details.fields`. */
function placeFailure(f: ApiFailure): string {
  if (f.status === 422 && f.reason === "requirements_not_met") {
    const fields = Array.isArray(f.details.fields) ? (f.details.fields as string[]) : [];
    const names = fields.map((x) => FIELD_NAMES[x] ?? x);
    return names.length
      ? `Add the ${names.join(", ")} before placing the order.`
      : (f.message ?? "Some details are missing.");
  }
  if (f.status === 422 && f.reason === "supplier_suspended")
    return "This supplier can't take orders right now. Your Draft stays in the cart.";
  if (f.status === 403 && f.reason === "email_not_verified")
    return "Verify your email address before placing an order.";
  if (f.status === 409 && f.reason === "fx_rate_unavailable")
    return "We can't record the exchange rate right now. Try again in a few minutes.";
  return describeFailure(f, "place the order");
}

export function ConfirmStep({ orderId }: { orderId: string }) {
  const { res, reload } = useResource(() => getOrder(orderId));
  if (res.state === "loading") return <PageSkeleton label="Loading your order" cards={2} />;
  if (res.state === "error")
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource={res.failure.status === 404 ? "this Draft order" : "your order"}
        next={stepHref("confirm", orderId)}
        exit={{ href: stepHref("cart"), label: "Back to Cart" }}
      />
    );
  if (res.state !== "ready") return null;
  if (res.data.status !== "draft") return <NotADraft order={res.data} />;
  return <ConfirmForm key={res.data.version} order={res.data} onReload={() => void reload()} />;
}

function ConfirmForm({ order, onReload }: { order: BuyerOrder; onReload: () => void }) {
  const router = useRouter();
  const saved = (order.paymentTermsCode ?? null) as PaymentTermsCode | null;
  const [terms, setTerms] = useState<PaymentTermsCode | null>(saved);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const conflictRef = useRef<HTMLDivElement>(null);
  // Bumped on each 409; the effect focuses the ConflictBanner after React has committed it (a requestAnimationFrame
  // from the failed save could run before the commit and find no banner).
  const [conflictFocus, setConflictFocus] = useState(0);
  useEffect(() => {
    if (conflictFocus > 0) conflictRef.current?.focus();
  }, [conflictFocus]);
  const editable = order.actions.submit;
  const changed = terms !== saved ? 1 : 0;
  const guard = useUnsavedChangesGuard(editable && changed > 0 && !busy);
  const missingShipping = !order.shipTo || !order.incoterm;

  const fail = (r: ApiFailure) => {
    setBusy(false);
    if (r.status === 409 && r.reason === "stale_version") {
      setConflict(true);
      setConflictFocus((n) => n + 1);
    } else setFailure(placeFailure(r));
  };

  const place = async () => {
    if (!terms) {
      setError("Choose the payment terms you agreed with the supplier.");
      return;
    }
    setBusy(true);
    setFailure(null);
    let version = order.version;
    if (changed) {
      const u = await updateDraft(order.id, { version, paymentTerms: terms });
      if (!u.ok) return fail(u);
      version = u.data.version;
    }
    const r = await submitDraft(order.id, version, crypto.randomUUID());
    if (!r.ok) return fail(r);
    router.replace(`/buyer/orders/${encodeURIComponent(order.id)}/confirmation`);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]" data-testid="confirm-step">
      <div className="flex min-w-0 flex-col gap-6">
        {conflict ? (
          <ConflictBanner ref={conflictRef} resource="this Draft order" onReload={onReload} />
        ) : null}
        {failure ? (
          <div data-testid="place-error">
            <InlineAlert tone="error" title="We couldn't place the order">
              {failure}
            </InlineAlert>
          </div>
        ) : null}
        {missingShipping ? (
          <div data-testid="missing-shipping">
            <InlineAlert
              tone="warning"
              title="Choose ship-to and incoterm first"
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href={stepHref("review", order.id)}>Review & Shipping</Link>
                </Button>
              }
            >
              This order needs a ship-to address and an incoterm before it can be placed.
            </InlineAlert>
          </div>
        ) : null}
        <section
          aria-labelledby="confirm-terms-h"
          className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
        >
          <h2 id="confirm-terms-h" className="t-h3 text-ink">
            Payment Terms
          </h2>
          <p className="t-body text-ink-muted">
            Tenzen does not take payment. You pay the supplier directly as agreed; Tenzen tracks the
            payment status on the order.
          </p>
          <FormField label="Payment terms" required error={error}>
            <RadioGroup
              value={terms ?? ""}
              onValueChange={(v) => {
                setTerms(v as PaymentTermsCode);
                setError(null);
              }}
              options={PAYMENT_TERMS_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
                hint: o.hint,
                disabled: !editable,
              }))}
            />
          </FormField>
        </section>
        <section
          aria-labelledby="confirm-review-h"
          className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
        >
          <h2 id="confirm-review-h" className="t-h3 text-ink">
            Order Review
          </h2>
          <dl className="grid gap-x-6 gap-y-3 md:grid-cols-2" data-testid="order-review">
            <div className="flex min-w-0 flex-col">
              <dt className="t-small text-ink-muted">Supplier</dt>
              <dd className="t-body text-ink [overflow-wrap:anywhere]">{order.supplier.name}</dd>
            </div>
            <div className="flex min-w-0 flex-col">
              <dt className="t-small text-ink-muted">Incoterm</dt>
              <dd className="t-body text-ink">{order.incoterm ?? "Not set"}</dd>
            </div>
            {order.buyerPoNumber ? (
              <div className="flex min-w-0 flex-col" data-testid="order-review-po">
                <dt className="t-small text-ink-muted">Your PO number</dt>
                <dd className="t-body text-ink [overflow-wrap:anywhere]">{order.buyerPoNumber}</dd>
              </div>
            ) : null}
            {order.forwarderNote ? (
              <div className="flex min-w-0 flex-col" data-testid="order-review-forwarder">
                <dt className="t-small text-ink-muted">Forwarder</dt>
                <dd className="t-body text-ink [overflow-wrap:anywhere]">{order.forwarderNote}</dd>
              </div>
            ) : null}
            <div className="flex min-w-0 flex-col md:col-span-2">
              <dt className="t-small text-ink-muted">Consignee</dt>
              <dd className="t-body text-ink [overflow-wrap:anywhere]">
                {order.shipTo
                  ? `${order.shipTo.contactName ? `${order.shipTo.contactName} · ` : ""}${addressLine(order.shipTo)}`
                  : "Not set"}
              </dd>
            </div>
          </dl>
          <OrderLinesTable
            lines={order.lines.map(lineView)}
            currency={order.currency}
            label={`Items from ${order.supplier.name}`}
            subtotalMinor={order.subtotal.amountMinor}
            totalMinor={order.total.amountMinor}
            shippingMinor={order.shippingCost.amountMinor}
            shippingNote="per agreed incoterm"
            linkComponent={Link}
          />
        </section>
        <div className="flex flex-col gap-3">
          <p className="t-small text-ink-muted">
            Placing the order sends it to {order.supplier.name} as Pending Supplier Acceptance. If
            they don&apos;t accept it within 5 days, it is cancelled automatically.
          </p>
          <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-between">
            <Button
              variant="outline"
              onClick={() => guard.requestLeave(() => router.push(stepHref("review", order.id)))}
            >
              Back
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void place()}
              {...(!editable
                ? { disabledReason: "You're viewing as another user, so changes are turned off." }
                : missingShipping
                  ? { disabledReason: "Choose ship-to and incoterm first." }
                  : {})}
              data-testid="place-order"
            >
              Place Order
            </Button>
          </div>
        </div>
      </div>
      <OrderSummaryRail order={order} showTerms />
      <UnsavedChangesDialog
        {...guard.dialogProps}
        formName="Payment & confirm"
        changedCount={changed}
      />
    </div>
  );
}
