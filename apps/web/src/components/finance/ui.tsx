"use client";
// Shared pieces of the M5 finance screens (T5-15): masked money cells, the export dialog (STL-10 / SFIN-05), the admin
// finance sub-navigation, labelled values and the portal load failure with the BR-FIN-20 "Finance is restricted" copy.
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import type { Currency, InvoiceSummary } from "@tenzen/shared";
import {
  Badge,
  Button,
  DatePicker,
  Dialog,
  ErrorState,
  FormField,
  MaskedAmount,
  PaymentStatusBadge,
  PermissionDenied,
  RadioGroup,
  Select,
  cn,
  tapTarget,
  useToast,
} from "@tenzen/ui";
import { describeFailure } from "@/components/shell/api-failure";
import { SessionExpired } from "@/components/supplier/states";
import { downloadExport, type ApiFailure } from "./api";
import { INVOICE_STATUS_LABEL, defaultRange, rangeError, type MoneyLike } from "./format";

/** Money that may be masked (BR-FIN-11): "Hidden" with a reason for screen readers, "—" when absent. */
export function Amount({
  value,
  masked,
  align,
  className,
}: {
  value: MoneyLike | null | undefined;
  masked?: boolean | undefined;
  align?: "start" | "end";
  className?: string;
}) {
  return (
    <MaskedAmount
      amountMinor={value ? value.amountMinor : null}
      currency={(value?.currency ?? "USD") as Currency}
      masked={!!masked}
      {...(align ? { align } : {})}
      {...(className ? { className } : {})}
    />
  );
}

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

/** Two-line cell: a strong first line and a muted second one. */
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

// A11Y-6: a 44 px hit area below md (tapTarget) and the shared focus ring.
const linkCls = cn(
  "rounded-sm text-brand-orange-ink underline underline-offset-2 hover:no-underline",
  "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
  tapTarget,
);
/** Inline text link in the brand style. */
export function TextLink({
  href,
  children,
  testId,
  label,
}: {
  href: string;
  children: ReactNode;
  testId?: string;
  label?: string;
}) {
  return (
    <Link
      href={href}
      className={linkCls}
      {...(testId ? { "data-testid": testId } : {})}
      {...(label ? { "aria-label": label } : {})}
    >
      {children}
    </Link>
  );
}

// ---- Admin finance sub-navigation ------------------------------------------------------------------------------------

export type FinanceSection =
  "dashboard" | "operations" | "invoices" | "settlements" | "exceptions" | "currency";

const SECTIONS: { value: FinanceSection; label: string; href: string }[] = [
  { value: "dashboard", label: "Overview", href: "/admin/finance" },
  { value: "operations", label: "Operations", href: "/admin/finance?tab=operations" },
  { value: "invoices", label: "Invoices", href: "/admin/finance/invoices" },
  { value: "settlements", label: "Settlements", href: "/admin/finance/settlements" },
  { value: "exceptions", label: "Exceptions", href: "/admin/finance/exceptions" },
  { value: "currency", label: "Payments & FX", href: "/admin/settings/currency" },
];

/**
 * The Finance area links (wireframe sidebar group "Finance": Overview, Invoices, Settlements, Payments & FX; 03 §E
 * adds Exceptions). The URL holds the current one; "Payments & FX" only for `admin.settings.fx_rates` holders.
 */
export function FinanceNav({
  current,
  showCurrency,
}: {
  current: FinanceSection;
  showCurrency: boolean;
}) {
  return (
    <nav aria-label="Finance sections" data-testid="finance-nav">
      <ul className="flex gap-6 overflow-x-auto border-b border-line">
        {SECTIONS.filter((s) => s.value !== "currency" || showCurrency).map((s) => (
          <li key={s.value}>
            <Link
              href={s.href}
              scroll={false}
              aria-current={s.value === current ? "page" : undefined}
              data-section={s.value}
              className={
                "t-body-strong -mb-px inline-flex min-h-10 items-center border-b-2 px-1 whitespace-nowrap focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-transparent max-md:min-h-11 " +
                (s.value === current
                  ? "border-brand-orange text-ink"
                  : "border-transparent text-ink-muted hover:text-ink")
              }
            >
              {s.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---- Export dialog ---------------------------------------------------------------------------------------------------

export interface ExportDialogProps<R extends string> {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: ReactNode;
  reports: readonly { value: R; label: string }[];
  defaultReport: R;
  /** Offer CSV / XLSX (STL-10); SFIN-05 is CSV only. */
  formats?: readonly ("csv" | "xlsx")[];
  pathFor: (q: { report: R; from: string; to: string; format: "csv" | "xlsx" }) => string;
  testId?: string;
}

/**
 * Export by date range (06 §11 "Export reports (CSV/XLSX): settlements, clearances, invoices by date range"; BR-FIN-10).
 * Validates the range like the API (both dates, from ≤ to, at most 366 days), downloads through fetch so a refusal
 * shows inline, and confirms with a toast. Masked amounts are empty cells in the file (BR-FIN-11).
 */
export function ExportDialog<R extends string>({
  open,
  onOpenChange,
  title,
  description,
  reports,
  defaultReport,
  formats = ["csv"],
  pathFor,
  testId = "export-dialog",
}: ExportDialogProps<R>) {
  const toast = useToast();
  const formId = useId();
  const [report, setReport] = useState<R>(defaultReport);
  const [range, setRange] = useState(defaultRange);
  const [format, setFormat] = useState<"csv" | "xlsx">(formats[0] ?? "csv");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (busy) return;
    setError(null);
    setFormError(null);
    onOpenChange(false);
  };
  const submit = async () => {
    const e = rangeError(range.from, range.to);
    setError(e);
    setFormError(null);
    if (e) return;
    setBusy(true);
    const f = await downloadExport(
      pathFor({ report, from: range.from, to: range.to, format }),
      `${report}-${range.from}-${range.to}.${format}`,
    );
    setBusy(false);
    if (f) {
      setFormError(exportFailureText(f));
      return;
    }
    toast.toast({
      tone: "success",
      title: "Export downloaded",
      description: `${range.from} to ${range.to}`,
    });
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      title={title}
      description={description}
      size="sm"
      mobileSheet="auto"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={busy}
            data-testid={`${testId}-confirm`}
          >
            Download
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        data-testid={testId}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {reports.length > 1 ? (
          <FormField label="Report" required>
            <Select
              options={reports}
              value={report}
              onValueChange={(v) => setReport(v as R)}
              aria-label="Report"
            />
          </FormField>
        ) : null}
        <div className="grid gap-4 md:grid-cols-2">
          <FormField label="From" required error={error ?? undefined}>
            <DatePicker
              value={range.from}
              onValueChange={(v) => setRange((r) => ({ ...r, from: v }))}
              data-testid={`${testId}-from`}
            />
          </FormField>
          <FormField label="To" required>
            <DatePicker
              value={range.to}
              onValueChange={(v) => setRange((r) => ({ ...r, to: v }))}
              data-testid={`${testId}-to`}
            />
          </FormField>
        </div>
        {formats.length > 1 ? (
          <FormField label="Format" required>
            <RadioGroup
              orientation="horizontal"
              options={formats.map((f) => ({ value: f, label: f.toUpperCase() }))}
              value={format}
              onValueChange={(v) => setFormat(v as "csv" | "xlsx")}
            />
          </FormField>
        ) : null}
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid={`${testId}-error`}>
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

function exportFailureText(f: ApiFailure): string {
  if (f.status === 422 && f.reason === "limit_reached")
    return "This range has more than 50,000 rows. Choose a shorter range.";
  if (f.status === 404) return "Exports aren't available right now.";
  if (f.status === 403) return "Your role doesn't include finance exports.";
  return describeFailure(f, "export");
}

// ---- Portal (buyer / supplier) failure states ------------------------------------------------------------------------

/**
 * Load failure inside the buyer or supplier portal: 401 → sign in again; 403 → the BR-FIN-20 restricted state (or the
 * given copy); anything else → error with the reference and Try Again (spec 10).
 */
export function PortalLoadFailure({
  failure,
  onRetry,
  resource,
  next,
  restricted,
  headingLevel = 2,
}: {
  failure: ApiFailure;
  onRetry: () => void;
  resource: string;
  next: string;
  restricted: { hint: string; exit: { href: string; label: string } };
  headingLevel?: 1 | 2;
}) {
  if (failure.status === 401) return <SessionExpired next={next} />;
  if (failure.status === 403)
    return (
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={headingLevel}
          resource={resource}
          hint={restricted.hint}
          exit={restricted.exit}
        />
      </div>
    );
  return (
    <div data-testid="load-error">
      <ErrorState
        headingLevel={headingLevel}
        title={`We couldn't load ${resource}`}
        message={describeFailure(failure, "load")}
        {...(failure.requestId ? { errorRef: failure.requestId } : {})}
        onRetry={onRetry}
        supportHref="/help"
      />
    </div>
  );
}

/** BR-FIN-20 copy for supplier roles without `supplier.finance.view` (Sales, Logistics, Viewer). */
export const SUPPLIER_FINANCE_RESTRICTED = {
  hint: "Finance is restricted for your role. Ask your company Owner if you need access.",
  exit: { href: "/supplier", label: "Go to Supplier Dashboard" },
};

export const BUYER_FINANCE_RESTRICTED = {
  hint: "Invoices are restricted for your role. Ask your company Owner if you need access.",
  exit: { href: "/buyer", label: "Go to Buyer Dashboard" },
};

/** Server-rendered "Finance is restricted" page (supplier roles without `supplier.finance.view`, BR-FIN-20). */
export function SupplierFinanceDenied() {
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="permission-denied">
      <PermissionDenied headingLevel={1} resource="Finance" {...SUPPLIER_FINANCE_RESTRICTED} />
    </div>
  );
}

// ---- Invoice status ----------------------------------------------------------------------------------------------

const STATUS_TONE: Record<string, "success" | "warning" | "error" | "neutral"> = {
  paid: "success",
  partially_paid: "warning",
  unpaid: "neutral",
  overdue: "error",
};

/** Invoice status (FF_INVOICE_STATUS) or, while it is off, the order's payment status. */
export function InvoiceStatusCell({
  inv,
}: {
  inv: Pick<InvoiceSummary, "status" | "paymentStatus">;
}) {
  if (inv.status)
    return (
      <Badge tone={STATUS_TONE[inv.status] ?? "neutral"} dot>
        {INVOICE_STATUS_LABEL[inv.status] ?? inv.status}
      </Badge>
    );
  if (inv.paymentStatus)
    return (
      <span className="inline-flex flex-col items-start gap-0.5">
        <PaymentStatusBadge status={inv.paymentStatus} />
        <span className="t-small text-ink-muted">Order payment</span>
      </span>
    );
  return <span className="text-ink-muted">—</span>;
}
