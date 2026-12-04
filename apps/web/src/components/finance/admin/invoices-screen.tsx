"use client";
// WF-100 Invoices `/admin/finance/invoices` (INV-01, INV-04, STL-10; 06 §11): every proforma and commercial invoice
// record across orders, with type, issue date and search filters, Record Invoice (`admin.finance.clear`) and the CSV /
// XLSX export (`admin.finance.export`, BR-FIN-10). Status column: the BR-FIN-23 invoice status only while
// FF_INVOICE_STATUS is on (B-98; the API returns `status: null` otherwise), else the order's payment status.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Search } from "lucide-react";
import {
  Badge,
  Button,
  CursorPagination,
  DataTable,
  DateText,
  DatePicker,
  EmptyState,
  FormField,
  Input,
  PaymentStatusBadge,
  RecordId,
  Select,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import {
  adminInvoicePdfHref,
  financeExportPath,
  listAdminInvoices,
  type InvoiceSummary,
  type InvoiceType,
} from "../api";
import { INVOICE_STATUS_LABEL, INVOICE_TYPE_LABEL, invoiceTypeLabel } from "../format";
import { Amount, ExportDialog, FinanceNav, Stack } from "../ui";
import type { FinanceCaps } from "./payment-drawer";
import { RecordInvoiceDialog } from "./record-invoice";

export const invoiceHref = (id: string) => `/admin/finance/invoices/${encodeURIComponent(id)}`;

const STATUS_TONE: Record<string, "success" | "warning" | "error" | "neutral"> = {
  paid: "success",
  partially_paid: "warning",
  unpaid: "neutral",
  overdue: "error",
};

/** Invoice status (FF_INVOICE_STATUS) or, while it is off, the order's payment status. */
export function InvoiceStatusCell({ inv }: { inv: Pick<InvoiceSummary, "status" | "paymentStatus"> }) {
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

type Filters = { type: string; from: string; to: string };
const NO_FILTERS: Filters = { type: "any", from: "", to: "" };

export function AdminInvoicesScreen({
  caps,
  showCurrency,
  platformFee,
  initialQ,
}: {
  caps: FinanceCaps;
  showCurrency: boolean;
  platformFee: boolean;
  initialQ?: string | undefined;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [applied, setApplied] = useState<Filters>(NO_FILTERS);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const [recording, setRecording] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { res, reload } = useResource(
    () =>
      listAdminInvoices({
        ...(applied.type !== "any" ? { type: applied.type as InvoiceType } : {}),
        ...(applied.from ? { issuedFrom: applied.from } : {}),
        ...(applied.to ? { issuedTo: applied.to } : {}),
        ...(q ? { q } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      }),
    [applied, q, cursor],
  );
  const filtered = q !== "" || JSON.stringify(applied) !== JSON.stringify(NO_FILTERS);
  const clear = () => {
    setDraft(NO_FILTERS);
    setApplied(NO_FILTERS);
    setRangeError(null);
    setDraftQ("");
    setQ("");
    setCursors([undefined]);
  };
  const typeOptions = [
    { value: "any", label: "Any type" },
    { value: "proforma", label: INVOICE_TYPE_LABEL.proforma! },
    { value: "commercial", label: INVOICE_TYPE_LABEL.commercial! },
    ...(platformFee ? [{ value: "platform_fee", label: INVOICE_TYPE_LABEL.platform_fee! }] : []),
  ];

  const columns: Column<InvoiceSummary>[] = [
    {
      id: "invoice",
      header: "Invoice",
      hideable: false,
      mobile: "title",
      cell: (i) => (
        <Stack
          title={
            <Link
              href={invoiceHref(i.id)}
              className="text-ink underline-offset-2 hover:underline"
              data-testid={`invoice-link-${i.id}`}
            >
              <RecordId id={i.id} />
            </Link>
          }
          sub={`${i.number} · ${invoiceTypeLabel(i.type)}`}
        />
      ),
    },
    {
      id: "order",
      header: "Order",
      mobile: "field",
      cell: (i) => (
        <Link
          href={`/admin/orders/${encodeURIComponent(i.order.id)}`}
          className="text-brand-orange-ink underline underline-offset-2"
        >
          <RecordId id={i.order.id} />
        </Link>
      ),
    },
    {
      id: "parties",
      header: "Supplier → Buyer",
      mobile: "field",
      cell: (i) => (
        <span className="break-words">
          {i.supplier?.name ?? "—"} → {i.buyer?.name ?? "—"}
        </span>
      ),
    },
    {
      id: "issued",
      header: "Issued",
      cell: (i) => (
        <span className="whitespace-nowrap">
          <DateText value={i.issuedAt} />
        </span>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (i) => <Amount value={i.amount} masked={i.masked} align="end" />,
    },
    { id: "status", header: "Status", mobile: "status", cell: (i) => <InvoiceStatusCell inv={i} /> },
  ];

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid="admin-invoices">
      <PageHeader
        title="Invoices"
        subtitle="All proforma and commercial invoices across orders."
        actions={
          <>
            {caps.export ? (
              <Button variant="outline" onClick={() => setExporting(true)} data-testid="invoices-export">
                Export
              </Button>
            ) : null}
            {caps.clear ? (
              <Button variant="primary" onClick={() => setRecording(true)} data-testid="record-invoice">
                Record Invoice
              </Button>
            ) : null}
          </>
        }
      />
      <FinanceNav current="invoices" showCurrency={showCurrency} />
      <form
        aria-label="Invoice filters"
        className="grid gap-4 rounded-lg border border-line bg-surface p-4 @2xl:grid-cols-3 @2xl:items-end @5xl:grid-cols-[repeat(3,minmax(0,1fr))_auto]"
        data-testid="invoice-filters"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.from && draft.to && draft.from > draft.to) {
            setRangeError("The start date must be on or before the end date.");
            return;
          }
          setRangeError(null);
          setApplied(draft);
          setCursors([undefined]);
        }}
      >
        <FormField label="Type">
          <Select options={typeOptions} value={draft.type} onValueChange={(v) => setDraft({ ...draft, type: v })} />
        </FormField>
        <FormField label="Issued from" error={rangeError ?? undefined}>
          <DatePicker value={draft.from} onValueChange={(v) => setDraft({ ...draft, from: v })} />
        </FormField>
        <FormField label="Issued to">
          <DatePicker value={draft.to} onValueChange={(v) => setDraft({ ...draft, to: v })} />
        </FormField>
        <div className="flex flex-wrap gap-2 @2xl:col-span-3 @5xl:col-span-1">
          <Button type="submit" variant="primary" data-testid="apply-filters">
            Apply Filters
          </Button>
          {filtered ? (
            <Button type="button" variant="ghost" onClick={clear}>
              Clear
            </Button>
          ) : null}
        </div>
      </form>
      <form
        role="search"
        aria-label="Search invoices"
        className="flex min-w-0 items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          setCursors([undefined]);
          router.replace(
            `/admin/finance/invoices${draftQ.trim() ? `?q=${encodeURIComponent(draftQ.trim())}` : ""}`,
            { scroll: false },
          );
        }}
      >
        <FormField label="Search" className="min-w-0 flex-1">
          <Input
            type="search"
            value={draftQ}
            onChange={(e) => setDraftQ(e.target.value)}
            placeholder="INV ID, invoice number, order, buyer or supplier"
            prefix={<Search aria-hidden="true" size={16} />}
            data-testid="invoice-search"
          />
        </FormField>
        <Button type="submit" variant="outline" data-testid="invoice-search-submit">
          Search
        </Button>
      </form>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading invoices" columns={6} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the invoices"
          next="/admin/finance/invoices"
        />
      ) : (
        <>
          <DataTable<InvoiceSummary>
            tableFrom="5xl"
            mobileStatus="below"
            label="Invoices"
            columns={columns}
            rows={res.data.items}
            getRowId={(i) => i.id}
            getRowLabel={(i) => i.id}
            columnToggle={false}
            mobileFieldLimit={3}
            maxHeightClass="max-h-none"
            rowActions={(i) => (
              <span className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link href={invoiceHref(i.id)} aria-label={`Open ${i.id}`} data-testid={`open-${i.id}`}>
                    Open
                  </Link>
                </Button>
                {i.file ? (
                  <Button asChild variant="ghost" size="sm">
                    <a
                      href={adminInvoicePdfHref(i.id)}
                      target="_blank"
                      rel="noopener"
                      aria-label={`Download the PDF of ${i.id}`}
                      data-testid={`pdf-${i.id}`}
                    >
                      PDF
                    </a>
                  </Button>
                ) : null}
              </span>
            )}
            empty={
              filtered ? (
                <EmptyState
                  title="No invoices match"
                  description="Try another type, date range or search, or clear the filters."
                  action={
                    <Button variant="outline" onClick={clear} data-testid="clear-filters">
                      Clear Filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  title="No invoices yet"
                  description="Invoices appear here once Finance records a supplier's proforma or commercial invoice for an order."
                />
              )
            }
          />
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
              summary={`Page ${cursors.length}`}
            />
          ) : null}
        </>
      )}
      {recording ? (
        <RecordInvoiceDialog
          platformFee={platformFee}
          onClose={() => setRecording(false)}
          onCreated={(inv) => {
            setRecording(false);
            router.push(invoiceHref(inv.id));
          }}
        />
      ) : null}
      {exporting ? (
        <ExportDialog
          open
          onOpenChange={(o) => setExporting(o)}
          title="Export invoices"
          description="Invoices issued in a date range, as CSV or XLSX. Exports are audit-logged."
          reports={[{ value: "invoices", label: "Invoices" }] as const}
          defaultReport="invoices"
          formats={["csv", "xlsx"]}
          pathFor={financeExportPath}
          testId="invoices-export-dialog"
        />
      ) : null}
    </div>
  );
}
