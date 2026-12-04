"use client";
// Pieces shared by the M4 operations screens (WF-068 / WF-069 / WF-070 / WF-091 / WF-098): signal chips, labels of
// the Ops flag types, money and party lines, and the order flag dialogs (AORD-10 flag, AORD-13 clear flag).
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { formatMoney, type Currency, type OrderFlagType, type OrderSignal } from "@tenzen/shared";
import {
  Button,
  Dialog,
  ExceptionChip,
  FormField,
  Select,
  Textarea,
  cn,
  countryName,
} from "@tenzen/ui";
import { describeFailure, type ApiFailure } from "../common/api";
import { ReasonDialog } from "../common/ui";

/** The DS focus ring (packages/ui ui-classes `focusRing`, not exported). */
export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:shadow-focus focus-visible:outline-offset-0";

/**
 * Signals that approved rules define (CTO D3, B-84): manual Ops flags, supplier suspended (BR-SUP-04), disputed,
 * on hold, supplier-reported delay (BR-SHP-02/03), missing tracking (BR-SHP-05), awaiting confirmation. The derived
 * B-84 signals exist only with FF_ORDER_EXCEPTION_RULES on and `delivery_issue` only with FF_DELIVERY_CONDITION_ALERTS.
 */
export const APPROVED_SIGNALS: readonly OrderSignal[] = [
  "flagged",
  "disputed",
  "on_hold",
  "supplier_suspended",
  "shipment_delayed",
  "missing_tracking",
  "awaiting_confirmation",
];
const RULE_SIGNALS: readonly OrderSignal[] = [
  "late_acceptance",
  "production_delay",
  "document_missing",
  "payment_exception",
  "shipment_exception",
];

export function signalsFor(flags: {
  exceptionRules: boolean;
  deliveryAlerts: boolean;
}): OrderSignal[] {
  return [
    ...APPROVED_SIGNALS,
    ...(flags.exceptionRules ? RULE_SIGNALS : []),
    ...(flags.deliveryAlerts ? (["delivery_issue"] as const) : []),
  ];
}

/** The five 06 §9 flag types Operations set by hand (BR-ORD-23, AORD-10). */
export const MANUAL_FLAG_TYPES = [
  "late_acceptance",
  "production_delay",
  "shipment_delayed",
  "document_missing",
  "payment_exception",
] as const satisfies readonly OrderFlagType[];

export const FLAG_TYPE_LABEL: Record<OrderFlagType, string> = {
  late_acceptance: "Late acceptance",
  production_delay: "Production delay",
  shipment_delayed: "Shipment delayed",
  document_missing: "Document missing",
  payment_exception: "Payment exception",
  supplier_suspended: "Supplier suspended",
  delivery_issue: "Delivery issue",
};

/** Exception chips of one row or header. `flagCount` adds the number of open flags to "Flagged". */
export function SignalChips({
  signals,
  flagCount = 0,
  empty = "—",
}: {
  signals: readonly OrderSignal[];
  flagCount?: number;
  empty?: ReactNode;
}) {
  if (!signals.length) return <span className="text-ink-muted">{empty}</span>;
  return (
    <span className="flex flex-wrap gap-1" data-testid="order-signals">
      {signals.map((s) => (
        <ExceptionChip
          key={s}
          signal={s}
          {...(s === "flagged" && flagCount > 1 ? { detail: `×${flagCount}` } : {})}
        />
      ))}
    </span>
  );
}

export const moneyText = (m: { amountMinor: number; currency: string } | null | undefined) =>
  m ? formatMoney({ amountMinor: m.amountMinor, currency: m.currency as Currency }) : "—";

export function Stack({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      {/* `anywhere` (not break-word) lowers the min-content width, so a long name wraps instead of widening a
          table past its box (M5 UX-2). */}
      <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{title}</span>
      {sub ? <span className="t-small text-ink-muted [overflow-wrap:anywhere]">{sub}</span> : null}
    </span>
  );
}

/** "Hamburg Home GmbH · Germany" */
export const partyLine = (name: string, country?: string | null) => {
  const c = countryName(country ?? null);
  return c ? `${name} · ${c}` : name;
};

/** Whole days since an instant ("0 d" on the first day). */
export function ageDays(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
}

export const orderHref = (id: string) => `/admin/orders/${encodeURIComponent(id)}`;
export const shipmentHref = (id: string) => `/admin/shipments/${encodeURIComponent(id)}`;

/** A labelled value in a definition list (detail pages). */
export function Field({
  label,
  children,
  testId,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" {...(testId ? { "data-testid": testId } : {})}>
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body break-words text-ink">{children}</dd>
    </div>
  );
}

/** Link-styled tabs (the URL holds the current one: `?tab=`). */
export function LinkTabs({
  label,
  items,
  current,
  testId,
}: {
  label: string;
  items: readonly { value: string; label: ReactNode; href: string }[];
  current: string;
  testId?: string;
}) {
  return (
    <nav aria-label={label} {...(testId ? { "data-testid": testId } : {})}>
      <ul className="flex gap-6 overflow-x-auto border-b border-line">
        {items.map((it) => (
          <li key={it.value}>
            <Link
              href={it.href}
              scroll={false}
              aria-current={it.value === current ? "page" : undefined}
              data-tab={it.value}
              className={cn(
                "t-body-strong -mb-px inline-flex min-h-10 items-center gap-1.5 border-b-2 px-1 whitespace-nowrap max-md:min-h-11",
                it.value === current
                  ? "border-brand-orange text-ink"
                  : "border-transparent text-ink-muted hover:text-ink",
                focusRing,
              )}
            >
              {it.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---- Flag dialogs (AORD-10 / AORD-13) --------------------------------------------------------------------------------

/** Flag an order: one of the five 06 §9 types plus a required note (3–1000). */
export function FlagOrderDialog({
  open,
  onOpenChange,
  orderId,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  orderId: string;
  onConfirm: (type: OrderFlagType, note: string) => Promise<ApiFailure | null>;
}) {
  const [type, setType] = useState("");
  const [typeError, setTypeError] = useState<string | null>(null);
  return (
    <ReasonDialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setType("");
          setTypeError(null);
        }
        onOpenChange(o);
      }}
      title={`Flag order ${orderId}?`}
      description="The order keeps its status and nobody is notified. It shows as Flagged in the monitor until the flag is cleared."
      confirmLabel="Flag Order"
      reasonLabel="Note"
      reasonHint="What needs attention. Recorded with the flag and in the audit log."
      testId="flag-dialog"
      onConfirm={async (note) => {
        if (!type) {
          setTypeError("Choose the flag type.");
          const msg = "Choose the flag type, then try again.";
          return {
            ok: false,
            status: 422,
            code: null,
            reason: null,
            message: msg,
            issues: [],
            requestId: null,
            details: {},
          };
        }
        return onConfirm(type as OrderFlagType, note);
      }}
    >
      <FormField label="Flag type" required error={typeError ?? undefined}>
        <Select
          options={MANUAL_FLAG_TYPES.map((t) => ({ value: t, label: FLAG_TYPE_LABEL[t] }))}
          value={type}
          placeholder="Choose a type"
          onValueChange={(v) => {
            setType(v);
            setTypeError(null);
          }}
        />
      </FormField>
    </ReasonDialog>
  );
}

/** Clear one open flag (optional note, max 1000). */
export function ClearFlagDialog({
  open,
  onOpenChange,
  title,
  children,
  canConfirm = true,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  children?: ReactNode;
  canConfirm?: boolean;
  onConfirm: (note: string) => Promise<ApiFailure | null>;
}) {
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setNote("");
    setFormError(null);
    onOpenChange(false);
  };
  const submit = async () => {
    setBusy(true);
    setFormError(null);
    const f = await onConfirm(note.trim());
    setBusy(false);
    if (f) setFormError(describeFailure(f));
    else close();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (busy ? undefined : o ? onOpenChange(true) : close())}
      title={title}
      description="The flag is marked cleared with your name. Nobody is notified."
      size="sm"
      mobileSheet="auto"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!canConfirm}
            onClick={() => void submit()}
            data-testid="clear-dialog-confirm"
          >
            Clear Flag
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        data-testid="clear-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (canConfirm) void submit();
        }}
      >
        {children}
        <FormField
          label="Note"
          optional
          hint="Why the flag no longer applies. Recorded in the audit log."
        >
          <Textarea
            value={note}
            rows={3}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </FormField>
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid="clear-dialog-error">
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
