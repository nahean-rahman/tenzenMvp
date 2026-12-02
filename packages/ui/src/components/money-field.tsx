"use client";
import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes } from "react";
import { formatMoney, type Currency } from "@tenzen/shared";
import { cn } from "../cn";
import { formatCount, type UnitLabel, unitFor } from "../lib/discovery";
import {
  formatMoneyInput,
  lineTotalMinor,
  parseMoneyInput,
  parseQuantityInput,
  sumMinor,
} from "../lib/quoting";
import { FormField, useFieldProps } from "./field";
import { controlBase, controlBorder } from "./ui-classes";

/* --------------------------------------------------------------- MoneyField */
export interface MoneyFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "defaultValue" | "onChange" | "type" | "inputMode" | "prefix"
> {
  /** Amount in minor units; null = empty. */
  valueMinor: bigint | null;
  /** Called with the parsed minor units on every valid edit (null when cleared). Invalid text does not call it. */
  onValueChange: (minor: bigint | null) => void;
  /** ISO currency of the amount (shown inside the field and read with it). */
  currency: Currency;
  /** Called on blur with a plain error message for unparseable text, or null when the text is valid (blur-first). */
  onValidityChange?: (error: string | null) => void;
  invalid?: boolean;
}

/**
 * Currency input (spec 02 §8 "currency input"). Text input with `inputMode="decimal"`, the ISO code shown at the
 * right and linked to the input with aria-describedby, so a screen reader hears "Unit price, edit text, USD". The
 * value is kept in minor units (bigint) and never as a float; on blur the text is normalised to `1,234.50`.
 * Use inside a FormField for the label, hint and error.
 */
export const MoneyField = forwardRef<HTMLInputElement, MoneyFieldProps>(function MoneyField(
  { valueMinor, onValueChange, currency, onValidityChange, invalid, className, onBlur, ...rest },
  ref,
) {
  const codeId = useId();
  const f = useFieldProps({
    id: rest.id,
    "aria-describedby": [rest["aria-describedby"], codeId].filter(Boolean).join(" "),
    invalid,
    required: rest.required,
  });
  const [text, setText] = useState(() => formatMoneyInput(valueMinor, currency));
  // Follow outside changes (template applied, form reset) without fighting the person's typing.
  const last = useRef<bigint | null>(valueMinor);
  useEffect(() => {
    if (valueMinor !== last.current) {
      last.current = valueMinor;
      setText(formatMoneyInput(valueMinor, currency));
    }
  }, [valueMinor, currency]);
  return (
    <div className={cn("relative", className)}>
      <input
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        {...rest}
        id={f.id}
        aria-describedby={f["aria-describedby"]}
        aria-invalid={f["aria-invalid"]}
        required={f.required}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const r = parseMoneyInput(e.target.value, currency);
          if (r.ok) {
            last.current = r.minor;
            onValueChange(r.minor);
          }
        }}
        onBlur={(e) => {
          const r = parseMoneyInput(text, currency);
          if (r.ok) setText(formatMoneyInput(r.minor, currency));
          onValidityChange?.(r.ok ? null : r.error);
          onBlur?.(e);
        }}
        className={cn(controlBase, controlBorder(f.invalid), "pr-14 text-right tabular-nums")}
      />
      <span
        id={codeId}
        className="t-small pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-muted"
      >
        {currency}
      </span>
    </div>
  );
});

/* ---------------------------------------------------------- QuantityInput */
function QuantityInput({
  value,
  onValueChange,
  onValidityChange,
  unitLabel,
  disabled,
}: {
  value: number | null;
  onValueChange: (n: number | null) => void;
  onValidityChange: (error: string | null) => void;
  unitLabel: string;
  disabled?: boolean;
}) {
  const unitId = useId();
  const f = useFieldProps({ "aria-describedby": unitId });
  const [text, setText] = useState(value === null ? "" : formatCount(value));
  const last = useRef<number | null>(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value === null ? "" : formatCount(value));
    }
  }, [value]);
  return (
    <div className="relative">
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        id={f.id}
        aria-describedby={f["aria-describedby"]}
        aria-invalid={f["aria-invalid"]}
        required={f.required}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const r = parseQuantityInput(e.target.value);
          if (r.ok) {
            last.current = r.value;
            onValueChange(r.value);
          }
        }}
        onBlur={() => {
          const r = parseQuantityInput(text);
          if (r.ok) setText(r.value === null ? "" : formatCount(r.value));
          onValidityChange(r.ok ? null : r.error);
        }}
        className={cn(controlBase, controlBorder(f.invalid), "pr-24 text-right tabular-nums")}
      />
      <span
        id={unitId}
        className="t-small pointer-events-none absolute inset-y-0 right-3 flex max-w-20 items-center truncate text-ink-muted"
      >
        {unitLabel}
      </span>
    </div>
  );
}

/* ------------------------------------------------------ QuotationLineEditor */
export interface QuotationLineValue {
  quantity: number | null;
  unitPriceMinor: bigint | null;
  /** Only used with `showFreight` (BR-QT-11, proposed, FF_QUOTATION_TEMPLATES). */
  freightMinor?: bigint | null;
}

export interface QuotationLineEditorProps {
  value: QuotationLineValue;
  onChange: (next: QuotationLineValue) => void;
  currency: Currency;
  /** Unit the quantity counts, e.g. { one: "Piece", other: "Pieces" } (from the RFQ / product). */
  unit: UnitLabel | string;
  /** Freight line (BR-QT-11 is proposed behind FF_QUOTATION_TEMPLATES: pass the flag, default off). */
  showFreight?: boolean;
  /** Server / submit errors per field. Blur errors from parsing are shown automatically. */
  errors?: { quantity?: string; unitPrice?: string; freight?: string };
  /** Group heading. Default "Price". */
  legend?: string;
  /** Freight label, e.g. "Freight (DAP)". */
  freightLabel?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Quotation price lines with an automatic total (WF-047, spec 05 §9 "total price (auto)", BR-QT-08): quantity ×
 * unit price, plus freight when the proposed freight line is on. Everything is bigint minor units in one currency.
 * The total is a preview; the server computes the stored total. The totals list is not a live region (it would
 * announce on every keystroke); a sentence under it says the total is calculated.
 */
export function QuotationLineEditor({
  value,
  onChange,
  currency,
  unit,
  showFreight,
  errors,
  legend = "Price",
  freightLabel = "Freight",
  disabled,
  className,
}: QuotationLineEditorProps) {
  const [blurErrors, setBlurErrors] = useState<{
    quantity?: string | null;
    unitPrice?: string | null;
    freight?: string | null;
  }>({});
  const subtotal = lineTotalMinor(value.quantity, value.unitPriceMinor);
  const total = showFreight
    ? subtotal === null
      ? null
      : sumMinor([subtotal, value.freightMinor])
    : subtotal;
  const unitOne = typeof unit === "string" ? unit : unit.one;
  const qtyUnit = unitFor(value.quantity ?? 2, unit);
  const fmt = (v: bigint | null | undefined) =>
    v === null || v === undefined ? "—" : formatMoney({ amountMinor: v, currency });
  return (
    <fieldset className={cn("m-0 min-w-0 border-0 p-0", className)} disabled={disabled}>
      <legend className="t-h3 mb-3 text-ink">{legend}</legend>
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          label="Quantity"
          required
          error={errors?.quantity ?? blurErrors.quantity ?? undefined}
        >
          <QuantityInput
            value={value.quantity}
            unitLabel={qtyUnit}
            disabled={disabled}
            onValueChange={(quantity) => {
              setBlurErrors((e) => ({ ...e, quantity: null }));
              onChange({ ...value, quantity });
            }}
            onValidityChange={(quantity) => setBlurErrors((e) => ({ ...e, quantity }))}
          />
        </FormField>
        <FormField
          label={`Unit price (per ${unitOne})`}
          required
          error={errors?.unitPrice ?? blurErrors.unitPrice ?? undefined}
        >
          <MoneyField
            currency={currency}
            valueMinor={value.unitPriceMinor}
            onValueChange={(unitPriceMinor) => {
              setBlurErrors((e) => ({ ...e, unitPrice: null }));
              onChange({ ...value, unitPriceMinor });
            }}
            onValidityChange={(unitPrice) => setBlurErrors((e) => ({ ...e, unitPrice }))}
          />
        </FormField>
        {showFreight ? (
          <FormField
            label={freightLabel}
            optional
            error={errors?.freight ?? blurErrors.freight ?? undefined}
          >
            <MoneyField
              currency={currency}
              valueMinor={value.freightMinor ?? null}
              onValueChange={(freightMinor) => {
                setBlurErrors((e) => ({ ...e, freight: null }));
                onChange({ ...value, freightMinor });
              }}
              onValidityChange={(freight) => setBlurErrors((e) => ({ ...e, freight }))}
            />
          </FormField>
        ) : null}
      </div>
      <dl
        aria-label="Quotation total"
        className="mt-4 flex flex-col gap-2 rounded-md border border-line bg-surface px-4 py-3"
      >
        {showFreight ? (
          <>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="t-body text-ink-muted">Subtotal</dt>
              <dd className="t-body m-0 text-ink tabular-nums">{fmt(subtotal)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="t-body text-ink-muted">{freightLabel}</dt>
              <dd className="t-body m-0 text-ink tabular-nums">
                {fmt(value.freightMinor ?? null)}
              </dd>
            </div>
          </>
        ) : null}
        <div
          className={cn(
            "flex items-baseline justify-between gap-4",
            showFreight && "border-t border-line pt-2",
          )}
        >
          <dt className="t-body-strong text-ink">Total quoted</dt>
          <dd className="t-h3 m-0 text-ink tabular-nums" data-testid="quotation-total">
            {fmt(total)}
          </dd>
        </div>
      </dl>
      <p className="t-small mt-2 text-ink-muted">
        {total === null
          ? "Enter a quantity and unit price to see the total."
          : `Calculated automatically: ${formatCount(value.quantity ?? 0)} × ${fmt(value.unitPriceMinor)}${
              showFreight && value.freightMinor ? ` + ${fmt(value.freightMinor)} freight` : ""
            }. The final total is confirmed when you submit.`}
      </p>
    </fieldset>
  );
}
