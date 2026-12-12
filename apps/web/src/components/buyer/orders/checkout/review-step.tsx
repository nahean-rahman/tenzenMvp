"use client";
// WF-021 review step (`/buyer/orders/new?step=review&order=ORD-…`): the Draft's items, ship-to from the company's BUY-03
// addresses (BR-ACC-15) and the incoterm (free choice, CTO D6). With FF_DIRECT_ORDER_MOQ_CHECK on (BR-ORD-27, B-40; the
// API sends `shippingOptions`) the incoterm is the WF-021 "Shipping Option" list of the incoterms the products offer, and
// the optional buyer PO number and forwarder fields are offered (shown to the supplier on WF-050). Shipping cost is 0 "per agreed incoterm": no freight
// is quoted after acceptance (the wireframe's "Quoted later" options are not built). "Continue to Payment Terms" saves
// with ORD-02 (versioned) and opens the confirm step. Guarded against leaving with unsaved choices (incl. Back, T4-15).
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  ConflictBanner,
  FormField,
  InlineAlert,
  OrderLinesTable,
  Input,
  RadioGroup,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { focusFirstInvalid } from "@tenzen/ui/focus";
import Link from "@/components/link";
import type { Address } from "@/components/buyer/api";
import { LoadFailure, PageSkeleton, useResource } from "@/components/supplier/states";
import {
  describeFailure,
  getOrder,
  listAddresses,
  updateDraft,
  type ApiResult,
  type BuyerOrder,
} from "./api";
import { NotADraft, OrderSummaryRail } from "./parts";
import { INCOTERM_HINTS, INCOTERM_OPTIONS, addressLine, lineView, stepHref, type Incoterm } from "./model";

type Data = { order: BuyerOrder; addresses: Address[] };

async function load(orderId: string): Promise<ApiResult<Data>> {
  const [o, a] = await Promise.all([getOrder(orderId), listAddresses()]);
  if (!o.ok) return o;
  if (!a.ok) return a;
  return {
    ok: true,
    data: { order: o.data, addresses: a.data.items.filter((x) => x.type === "ship_to") },
  };
}

export function ReviewStep({ orderId }: { orderId: string }) {
  const { res, reload } = useResource(() => load(orderId));
  if (res.state === "loading") return <PageSkeleton label="Loading your order" cards={2} />;
  if (res.state === "error")
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource={res.failure.status === 404 ? "this Draft order" : "your order"}
        next={stepHref("review", orderId)}
        exit={{ href: stepHref("cart"), label: "Back to Cart" }}
      />
    );
  if (res.state !== "ready") return null;
  if (res.data.order.status !== "draft") return <NotADraft order={res.data.order} />;
  return (
    <ReviewForm
      key={res.data.order.version}
      order={res.data.order}
      addresses={res.data.addresses}
      onReload={() => void reload()}
    />
  );
}

function ReviewForm({
  order,
  addresses,
  onReload,
}: {
  order: BuyerOrder;
  addresses: Address[];
  onReload: () => void;
}) {
  const router = useRouter();
  const savedAddress = order.shipTo?.addressId ?? null;
  const savedIncoterm = order.incoterm ?? null;
  const initialAddress =
    (savedAddress && addresses.some((a) => a.id === savedAddress) ? savedAddress : null) ??
    addresses.find((a) => a.isDefault)?.id ??
    (addresses.length === 1 ? addresses[0]!.id : null);
  const [address, setAddress] = useState<string | null>(initialAddress);
  const [incoterm, setIncoterm] = useState<Incoterm | null>(savedIncoterm);
  // BR-ORD-27 (B-40): non-null only with FF_DIRECT_ORDER_MOQ_CHECK on (direct Draft).
  const options = order.shippingOptions ?? null;
  const savedPo = order.buyerPoNumber ?? "";
  const savedForwarder = order.forwarderNote ?? "";
  const [po, setPo] = useState(savedPo);
  const [forwarder, setForwarder] = useState(savedForwarder);
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<{ address?: string; incoterm?: string; buyerPoNumber?: string; forwarderNote?: string }>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const conflictRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  // Bumped on each 409; the effect focuses the ConflictBanner after React has committed it (a requestAnimationFrame
  // from the failed save could run before the commit and find no banner).
  const [conflictFocus, setConflictFocus] = useState(0);
  useEffect(() => {
    if (conflictFocus > 0) conflictRef.current?.focus();
  }, [conflictFocus]);
  const editable = order.actions.edit;

  const poChanged = options !== null && po.trim() !== savedPo;
  const forwarderChanged = options !== null && forwarder.trim() !== savedForwarder;
  const changed =
    (address !== savedAddress ? 1 : 0) +
    (incoterm !== savedIncoterm ? 1 : 0) +
    (poChanged ? 1 : 0) +
    (forwarderChanged ? 1 : 0);
  const guard = useUnsavedChangesGuard(editable && touched && changed > 0);
  const lines = order.lines.map(lineView);

  const submit = async () => {
    const e: typeof errors = {};
    if (!address) e.address = "Choose where the goods ship to.";
    if (!incoterm) e.incoterm = options ? "Choose a shipping option." : "Choose an incoterm.";
    else if (options && !options.includes(incoterm))
      e.incoterm = `The products ship ${options.join(", ")}. Choose one of them.`;
    if (options && po.trim().length > 60) e.buyerPoNumber = "Use 60 characters or fewer.";
    if (options && forwarder.trim().length > 500) e.forwarderNote = "Use 500 characters or fewer.";
    setErrors(e);
    if (e.address || e.incoterm || e.buyerPoNumber || e.forwarderNote) {
      // A11Y-M6-04: move focus to the first invalid control once the errors have rendered.
      focusFirstInvalid(() => formRef.current);
      return;
    }
    if (changed === 0) {
      router.push(stepHref("confirm", order.id));
      return;
    }
    setBusy(true);
    setFailure(null);
    const r = await updateDraft(order.id, {
      version: order.version,
      ...(address !== savedAddress ? { shipToAddressId: address } : {}),
      ...(incoterm !== savedIncoterm ? { incoterm } : {}),
      ...(poChanged ? { buyerPoNumber: po.trim() || null } : {}),
      ...(forwarderChanged ? { forwarderNote: forwarder.trim() || null } : {}),
    });
    if (!r.ok) {
      setBusy(false);
      if (r.status === 409 && r.reason === "stale_version") {
        setConflict(true);
        setConflictFocus((n) => n + 1);
      } else if (r.status === 422 && r.issues.some((i) => ["incoterm", "buyerPoNumber", "forwarderNote"].includes(i.path))) {
        const next: typeof errors = {};
        for (const i of r.issues) if (i.path === "incoterm" || i.path === "buyerPoNumber" || i.path === "forwarderNote") next[i.path] = i.message;
        setErrors(next);
        focusFirstInvalid(() => formRef.current);
      } else setFailure(describeFailure(r, "save your choices"));
      return;
    }
    setTouched(false);
    router.push(stepHref("confirm", order.id));
  };

  return (
    <div ref={formRef} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]" data-testid="review-step">
      <div className="flex min-w-0 flex-col gap-6">
        {conflict ? (
          <ConflictBanner ref={conflictRef} resource="this Draft order" onReload={onReload} />
        ) : null}
        {failure ? (
          <InlineAlert tone="error" title="We couldn't save your choices">
            {failure}
          </InlineAlert>
        ) : null}
        <section
          aria-labelledby="review-items-h"
          className="flex flex-col gap-3 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
        >
          <h2 id="review-items-h" className="t-h3 text-ink">
            Items from {order.supplier.name}
          </h2>
          <OrderLinesTable
            lines={lines}
            currency={order.currency}
            label={`Items from ${order.supplier.name}`}
            subtotalMinor={order.subtotal.amountMinor}
            totalMinor={order.total.amountMinor}
            shippingMinor={order.shippingCost.amountMinor}
            shippingNote="per agreed incoterm"
            linkComponent={Link}
          />
        </section>
        <section
          aria-labelledby="review-shipto-h"
          className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
        >
          <h2 id="review-shipto-h" className="t-h3 text-ink">
            Ship-to / Consignee
          </h2>
          {addresses.length === 0 ? (
            <div data-testid="no-ship-to">
              <InlineAlert
                tone="warning"
                title="Add a ship-to address first"
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href="/buyer/settings/addresses">Add Ship-to Address</Link>
                  </Button>
                }
              >
                Your company has no ship-to address yet. Add one in your company settings, then come
                back to this order.
              </InlineAlert>
            </div>
          ) : (
            <FormField label="Ship to" required error={errors.address}>
              <RadioGroup
                value={address ?? ""}
                onValueChange={(v) => {
                  setAddress(v);
                  setTouched(true);
                  setErrors((x) => ({ ...x, address: undefined }));
                }}
                options={addresses.map((a) => ({
                  value: a.id,
                  label: `${a.label}${a.isDefault ? " (default)" : ""}`,
                  hint: `${a.contactName ? `${a.contactName} · ` : ""}${addressLine(a)}`,
                  disabled: !editable,
                }))}
              />
            </FormField>
          )}
        </section>
        <section
          aria-labelledby="review-shipping-h"
          className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-4 md:p-5"
        >
          <h2 id="review-shipping-h" className="t-h3 text-ink">
            Shipping
          </h2>
          {options ? (
            <FormField
              label="Shipping option"
              required
              error={errors.incoterm}
              hint="The incoterms these products ship on. No freight is added to this order: shipping is arranged per the chosen incoterm."
            >
              <RadioGroup
                value={incoterm ?? ""}
                onValueChange={(v) => {
                  setIncoterm(v as Incoterm);
                  setTouched(true);
                  setErrors((x) => ({ ...x, incoterm: undefined }));
                }}
                options={options.map((v) => ({
                  value: v,
                  label: v,
                  hint: INCOTERM_HINTS[v],
                  disabled: !editable,
                }))}
              />
            </FormField>
          ) : (
            <FormField
              label="Incoterm"
              required
              error={errors.incoterm}
              hint="The shipping terms you agree with the supplier. No freight is added to this order: shipping is arranged per the agreed incoterm."
            >
              <Select
                options={INCOTERM_OPTIONS}
                value={incoterm ?? undefined}
                placeholder="Choose an incoterm"
                disabled={!editable}
                onValueChange={(v) => {
                  setIncoterm(v as Incoterm);
                  setTouched(true);
                  setErrors((x) => ({ ...x, incoterm: undefined }));
                }}
              />
            </FormField>
          )}
          {options ? (
            <>
              <FormField label="Your PO number" optional error={errors.buyerPoNumber} hint="Shown to the supplier on the order. Up to 60 characters.">
                <Input
                  value={po}
                  maxLength={60}
                  disabled={!editable}
                  autoComplete="off"
                  onChange={(e) => {
                    setPo(e.target.value);
                    setTouched(true);
                    setErrors((x) => ({ ...x, buyerPoNumber: undefined }));
                  }}
                  data-testid="checkout-po-number"
                />
              </FormField>
              <FormField
                label="Forwarder"
                optional
                error={errors.forwarderNote}
                hint="Your freight forwarder and contact, if you nominate one. Shown to the supplier. Up to 500 characters."
              >
                <Textarea
                  value={forwarder}
                  rows={3}
                  maxLength={500}
                  disabled={!editable}
                  onChange={(e) => {
                    setForwarder(e.target.value);
                    setTouched(true);
                    setErrors((x) => ({ ...x, forwarderNote: undefined }));
                  }}
                  data-testid="checkout-forwarder"
                />
              </FormField>
            </>
          ) : null}
        </section>
        <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-between">
          <Button
            variant="outline"
            onClick={() => guard.requestLeave(() => router.push(stepHref("cart")))}
          >
            Back to Cart
          </Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={() => void submit()}
            {...(!editable
              ? { disabledReason: "You're viewing as another user, so changes are turned off." }
              : addresses.length === 0
                ? { disabledReason: "Add a ship-to address to continue." }
                : {})}
            data-testid="continue-to-payment"
          >
            Continue to Payment Terms
          </Button>
        </div>
      </div>
      <OrderSummaryRail order={order} />
      <UnsavedChangesDialog
        {...guard.dialogProps}
        formName="Review & shipping"
        changedCount={changed}
      />
    </div>
  );
}
