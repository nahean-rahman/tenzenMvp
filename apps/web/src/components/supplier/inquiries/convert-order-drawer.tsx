"use client";
// WF-045 "Convert to order" (SINQ-08; BR-INQ-07; CTO D7) in the WF-121 right-side drawer. The supplier prices the
// lines (product, quantity, unit, unit price), the currency, incoterm and payment terms (BR-PAY-10) and may add a
// first message; the form is prefilled from the inquiry's product and quantity and, when one exists, its latest
// non-draft quotation (SQT-03: product, quantity, unit, unit price, currency, incoterm, payment terms). The result is
// a Draft order the buyer edits, submits or deletes (D6/D7); the inquiry becomes Converted to Order. Errors show on
// blur and on submit, focus goes to the first invalid field, one Idempotency-Key per body. Unsaved changes are guarded
// (closing the drawer, browser Back, links: useUnsavedChangesGuard, T4-15).
import { deferFocus } from "@tenzen/ui/focus";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CURRENCIES, INCOTERMS, RFQ_PAYMENT_PREFERENCES, type Currency } from "@tenzen/shared";
import {
  Button,
  Drawer,
  FormField,
  IconButton,
  InlineAlert,
  Input,
  LoadingRegion,
  Money,
  MoneyField,
  Select,
  SkeletonText,
  Textarea,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import {
  PAYMENT_LABELS,
  UNIT_SELECT_OPTIONS,
  incotermOptions,
  paymentOptions,
} from "@/components/rfq/labels";
import { getQuotation } from "@/components/supplier/quotations/api";
import { convertToOrder, type ConvertToOrderResult, type SupplierInquiry } from "./api";
import { describeInquiryFailure } from "./labels";
import { firstField } from "@/lib/first-field";

type Line = {
  key: string;
  productId: string | null;
  name: string;
  quantity: string;
  unit: string;
  unitPriceMinor: bigint | null;
};
type Form = {
  currency: Currency;
  incoterm: string;
  paymentTerms: string;
  message: string;
  lines: Line[];
};
type LineErrors = Partial<Record<"name" | "quantity" | "unit" | "unitPrice", string>>;

const NONE = "none";
const MAX_LINES = 50;
const MAX_QTY = 100_000_000;
const newKey = () => crypto.randomUUID();

const fingerprint = (f: Form) =>
  JSON.stringify({
    ...f,
    lines: f.lines.map(({ key: _k, unitPriceMinor, ...l }) => ({
      ...l,
      unitPriceMinor: unitPriceMinor?.toString() ?? null,
    })),
  });

function paymentCode(text: string | null | undefined): string {
  if (!text) return NONE;
  const t = text.trim().toLowerCase();
  const code = RFQ_PAYMENT_PREFERENCES.find(
    (p) => p === t || PAYMENT_LABELS[p].toLowerCase() === t,
  );
  return code ?? NONE;
}

function lineErrors(l: Line): LineErrors {
  const e: LineErrors = {};
  if (!l.name.trim()) e.name = "Enter the item name.";
  else if (l.name.trim().length > 200) e.name = "Keep the item name under 200 characters.";
  const q = Number(l.quantity);
  if (!l.quantity.trim()) e.quantity = "Enter the quantity.";
  else if (!Number.isInteger(q) || q < 1 || q > MAX_QTY)
    e.quantity = "Enter a whole number of at least 1.";
  if (!l.unit.trim()) e.unit = "Choose a unit.";
  if (l.unitPriceMinor === null || l.unitPriceMinor < 1n)
    e.unitPrice = "Enter a unit price above 0.";
  return e;
}

/** The prefill (D7): the inquiry's product and quantity, overridden by the latest non-draft quotation's terms. */
async function prefill(
  inq: SupplierInquiry,
): Promise<{ form: Form; fromQuotation: string | null }> {
  const base: Line = {
    key: newKey(),
    productId: inq.product?.id ?? null,
    name: inq.product?.name ?? "",
    quantity: inq.quantity ? String(inq.quantity) : "",
    unit: inq.unit ?? "",
    unitPriceMinor: null,
  };
  const form: Form = {
    currency: "USD",
    incoterm: NONE,
    paymentTerms: NONE,
    message: "",
    lines: [base],
  };
  const latest = [...inq.quotations]
    .filter((q) => q.status !== "draft")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!latest) return { form, fromQuotation: null };
  const r = await getQuotation(latest.id);
  const currency =
    (r.ok ? (r.data.unitPrice?.currency ?? r.data.total?.currency) : null) ??
    latest.unitPrice?.currency ??
    latest.total.currency;
  const unitPrice = r.ok ? r.data.unitPrice : (latest.unitPrice ?? null);
  form.currency = currency;
  form.lines = [
    {
      ...base,
      productId: (r.ok ? r.data.product?.id : null) ?? base.productId,
      name: (r.ok ? r.data.product?.name : null) ?? base.name,
      quantity: r.ok && r.data.quantity ? String(r.data.quantity) : base.quantity,
      unit: (r.ok ? r.data.unit : null) ?? base.unit,
      unitPriceMinor: unitPrice ? BigInt(unitPrice.amountMinor) : null,
    },
  ];
  if (r.ok) {
    if (r.data.incoterm && (INCOTERMS as readonly string[]).includes(r.data.incoterm))
      form.incoterm = r.data.incoterm;
    form.paymentTerms = paymentCode(r.data.paymentTerms);
  }
  return { form, fromQuotation: latest.id };
}

export function ConvertOrderDrawer({
  open,
  onOpenChange,
  inquiry,
  onConverted,
  onConflict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inquiry: SupplierInquiry;
  onConverted: (r: ConvertToOrderResult) => void;
  /** 409: the inquiry changed (e.g. converted or closed meanwhile); the page reloads it. */
  onConflict: () => void;
}) {
  const [form, setForm] = useState<Form | null>(null);
  const [initial, setInitial] = useState<string>("");
  const [source, setSource] = useState<string | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idem = useRef<{ fp: string; key: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // Prefill when the drawer opens; the page remounts the drawer (`key`) per opening, so the latest quotation is read.
  // A reload of the inquiry while the drawer is open (e.g. after a 409) never re-prefills over the person's edits.
  const inquiryRef = useRef(inquiry);
  const prefilled = useRef(false);
  useEffect(() => {
    if (!open || prefilled.current) return;
    let live = true;
    void prefill(inquiryRef.current).then(({ form: f, fromQuotation }) => {
      if (!live) return;
      prefilled.current = true;
      setForm(f);
      setInitial(fingerprint(f));
      setSource(fromQuotation);
    });
    return () => {
      live = false;
    };
  }, [open]);

  // A11Y-07 (T4-43): the prefill arrives after the drawer opened on Close; once the form shows, and while focus is
  // still on that Close button, move it to the first field.
  const formShown = open && !!form;
  useEffect(() => {
    if (!formShown) return;
    const a = document.activeElement;
    if (a instanceof HTMLElement && a.getAttribute("aria-label") === "Close drawer") firstField(formRef.current)?.focus();
  }, [formShown]);

  const dirty = open && !!form && fingerprint(form) !== initial;
  const { requestLeave, dialogProps } = useUnsavedChangesGuard(dirty);

  const errors = useMemo(() => (form ? form.lines.map(lineErrors) : []), [form]);
  const shown = (i: number, f: keyof LineErrors) =>
    submitted || touched[`${i}.${f}`] ? errors[i]?.[f] : undefined;
  const touch = (i: number, f: keyof LineErrors) =>
    setTouched((t) => ({ ...t, [`${i}.${f}`]: true }));

  const close = (o: boolean) => {
    if (o) return onOpenChange(true);
    if (busy) return;
    requestLeave(() => onOpenChange(false));
  };

  const setLine = (i: number, patch: Partial<Line>) =>
    setForm((f) =>
      f ? { ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) } : f,
    );

  const total = form?.lines.reduce(
    (a, l) =>
      a +
      (l.unitPriceMinor ?? 0n) *
        BigInt(Number.isInteger(Number(l.quantity)) ? Number(l.quantity) : 0),
    0n,
  );

  const submit = async () => {
    if (!form) return;
    setSubmitted(true);
    const bad = errors.findIndex((e) => Object.keys(e).length > 0);
    if (bad >= 0) {
      deferFocus(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]'));
      return;
    }
    const body = {
      currency: form.currency,
      lines: form.lines.map((l) => ({
        productId: l.productId,
        name: l.name.trim(),
        quantity: Number(l.quantity),
        unit: l.unit.trim(),
        unitPrice: { amountMinor: Number(l.unitPriceMinor), currency: form.currency },
      })),
      incoterm: form.incoterm === NONE ? null : form.incoterm,
      paymentTerms: form.paymentTerms === NONE ? null : form.paymentTerms,
      ...(form.message.trim() ? { message: form.message.trim() } : {}),
    };
    const fp = JSON.stringify(body);
    if (idem.current?.fp !== fp) idem.current = { fp, key: newKey() };
    setBusy(true);
    setFailure(null);
    const r = await convertToOrder(inquiry.id, body, idem.current.key);
    setBusy(false);
    if (!r.ok) {
      if (r.status !== 0 && r.status < 500) idem.current = null;
      setFailure(describeInquiryFailure(r, "convert"));
      if (r.status === 409) onConflict();
      return;
    }
    setInitial(fingerprint(form));
    onConverted(r.data);
  };

  const unitOptions = (u: string) =>
    u && !UNIT_SELECT_OPTIONS.some((o) => o.value === u)
      ? [{ value: u, label: u }, ...UNIT_SELECT_OPTIONS]
      : UNIT_SELECT_OPTIONS;

  return (
    <>
      <Drawer
        open={open}
        onOpenChange={close}
        width="lg"
        title={`Convert ${inquiry.id} to an order`}
        initialFocus={() => firstField(formRef.current)}
        description={`Creates a Draft order for ${inquiry.buyerInfo.companyName} to review and place. Nothing is charged.`}
        footer={
          <>
            <Button variant="outline" onClick={() => close(false)} disabled={busy}>
              Go Back
            </Button>
            <Button
              variant="primary"
              onClick={() => void submit()}
              loading={busy}
              disabled={!form}
              data-testid="convert-submit"
            >
              Create Draft Order
            </Button>
          </>
        }
      >
        {!form ? (
          <LoadingRegion label="Loading the order details">
            <SkeletonText lines={6} />
          </LoadingRegion>
        ) : (
          <form
            ref={formRef}
            noValidate
            className="flex flex-col gap-5"
            data-testid="convert-form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {source ? (
              <p className="t-small text-ink-muted" data-testid="convert-prefill-source">
                Prefilled from quotation {source}. Change anything before you create the order.
              </p>
            ) : (
              <p className="t-small text-ink-muted" data-testid="convert-prefill-source">
                Prefilled from the inquiry. Add your unit price before you create the order.
              </p>
            )}
            {failure ? (
              <div data-testid="convert-error">
                <InlineAlert tone="error" title="We couldn't create the order">
                  {failure}
                </InlineAlert>
              </div>
            ) : null}

            <FormField label="Currency" required>
              <Select
                options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                value={form.currency}
                onValueChange={(v) => setForm({ ...form, currency: v as Currency })}
                className="w-full md:w-48"
              />
            </FormField>

            <fieldset className="flex min-w-0 flex-col gap-4">
              <legend className="t-h4 mb-2 text-ink">Items</legend>
              {form.lines.map((l, i) => (
                <div
                  key={l.key}
                  className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3"
                  data-testid={`convert-line-${i}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="t-small font-semibold text-ink">Item {i + 1}</p>
                    {form.lines.length > 1 ? (
                      <IconButton
                        label={`Remove item ${i + 1}`}
                        icon={<Trash2 size={16} />}
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setForm({ ...form, lines: form.lines.filter((_, j) => j !== i) })
                        }
                      />
                    ) : null}
                  </div>
                  <FormField label="Item name" required error={shown(i, "name")}>
                    <Input
                      value={l.name}
                      maxLength={200}
                      onChange={(e) => setLine(i, { name: e.target.value })}
                      onBlur={() => touch(i, "name")}
                      data-testid={`convert-line-${i}-name`}
                    />
                  </FormField>
                  <div className="grid min-w-0 gap-3 md:grid-cols-3">
                    <FormField label="Quantity" required error={shown(i, "quantity")}>
                      <Input
                        inputMode="numeric"
                        value={l.quantity}
                        onChange={(e) =>
                          setLine(i, { quantity: e.target.value.replace(/[^\d]/g, "") })
                        }
                        onBlur={() => touch(i, "quantity")}
                        data-testid={`convert-line-${i}-quantity`}
                      />
                    </FormField>
                    <FormField label="Unit" required error={shown(i, "unit")}>
                      <Select
                        options={unitOptions(l.unit)}
                        value={l.unit}
                        placeholder="Choose a unit"
                        onValueChange={(v) => {
                          setLine(i, { unit: v });
                          touch(i, "unit");
                        }}
                        invalid={!!shown(i, "unit")}
                        className="w-full"
                      />
                    </FormField>
                    <FormField label="Unit price" required error={shown(i, "unitPrice")}>
                      <MoneyField
                        valueMinor={l.unitPriceMinor}
                        currency={form.currency}
                        onValueChange={(v) => setLine(i, { unitPriceMinor: v })}
                        onBlur={() => touch(i, "unitPrice")}
                        invalid={!!shown(i, "unitPrice")}
                        data-testid={`convert-line-${i}-price`}
                      />
                    </FormField>
                  </div>
                </div>
              ))}
              {form.lines.length < MAX_LINES ? (
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  onClick={() =>
                    setForm({
                      ...form,
                      lines: [
                        ...form.lines,
                        {
                          key: newKey(),
                          productId: null,
                          name: "",
                          quantity: "",
                          unit: "",
                          unitPriceMinor: null,
                        },
                      ],
                    })
                  }
                  data-testid="convert-add-line"
                >
                  <Plus aria-hidden="true" size={16} />
                  Add Item
                </Button>
              ) : null}
              <p className="t-body flex flex-wrap justify-between gap-2 border-t border-line pt-3 text-ink">
                <span>Order total (shipping per agreed incoterm)</span>
                <span className="font-semibold" data-testid="convert-total">
                  <Money amountMinor={total ?? 0n} currency={form.currency} />
                </span>
              </p>
            </fieldset>

            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              <FormField label="Incoterm" optional>
                <Select
                  options={[{ value: NONE, label: "Not set" }, ...incotermOptions]}
                  value={form.incoterm}
                  onValueChange={(v) => setForm({ ...form, incoterm: v })}
                  className="w-full"
                />
              </FormField>
              <FormField label="Payment terms" optional>
                <Select
                  options={[{ value: NONE, label: "Not set" }, ...paymentOptions]}
                  value={form.paymentTerms}
                  onValueChange={(v) => setForm({ ...form, paymentTerms: v })}
                  className="w-full"
                />
              </FormField>
            </div>

            <FormField
              label="Message to the buyer"
              optional
              hint="Starts the order conversation, for example what to check before placing the order."
            >
              <Textarea
                value={form.message}
                rows={3}
                maxLength={2000}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                data-testid="convert-message"
              />
            </FormField>
            <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
          </form>
        )}
      </Drawer>
      <UnsavedChangesDialog {...dialogProps} formName="Convert to order" />
    </>
  );
}
