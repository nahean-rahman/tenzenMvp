"use client";
// WF-101 Invoice detail `/admin/finance/invoices/:id` (INV-02, INV-03, PAY-03; 06 §11). Shows the uploaded invoice PDF
// (no generated PDF: FF_INVOICE_PDF off, B-19), the invoice facts, the order's payment with "Record Payment Receipt"
// (PAY-03 on the order's payment, D-24 tracking only) and the history. "Reconcile" is B-18 (FF_BANK_RECONCILIATION
// off) and not shown.
import { useState } from "react";
import { FileText } from "lucide-react";
import {
  Breadcrumbs,
  Button,
  Card,
  ClearanceEligibility,
  DateText,
  PaymentStatusBadge,
  RecordId,
  formatBytes,
} from "@tenzen/ui";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { adminInvoicePdfHref, getAdminInvoice, type AdminInvoice } from "../api";
import { invoiceTypeLabel, paymentActions } from "../format";
import { Amount, Field, InvoiceStatusCell, TextLink } from "../ui";
import { HistoryList } from "./history";
import { PaymentActionDialog, type PaymentAction } from "./payment-actions";
import { PaymentDrawer, type FinanceCaps } from "./payment-drawer";

export function InvoiceDetailScreen({
  invoiceId,
  caps,
  platformFee,
}: {
  invoiceId: string;
  caps: FinanceCaps;
  platformFee: boolean;
}) {
  const { res, reload } = useResource(() => getAdminInvoice(invoiceId), [invoiceId]);
  const [act, setAct] = useState<PaymentAction | null>(null);
  const [drawer, setDrawer] = useState(false);
  const crumbs = (
    <Breadcrumbs
      items={[
        { label: "Finance", href: "/admin/finance" },
        { label: "Invoices", href: "/admin/finance/invoices" },
        { label: invoiceId },
      ]}
    />
  );
  if (res.state === "loading")
    return (
      <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
        {crumbs}
        <DetailSkeleton label="Loading the invoice" />
      </div>
    );
  if (res.state === "error")
    return (
      <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
        {crumbs}
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="this invoice"
          next={`/admin/finance/invoices/${encodeURIComponent(invoiceId)}`}
          headingLevel={1}
          notFoundExit={{ href: "/admin/finance/invoices", label: "Back to Invoices" }}
        />
      </div>
    );
  const inv: AdminInvoice = res.data;
  const p = inv.payment;
  const a = p ? paymentActions(p, caps.clear) : null;

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="invoice-detail"
    >
      <PageHeader
        breadcrumb={crumbs}
        title={
          <>
            Invoice <RecordId id={inv.id} className="t-h1" />
          </>
        }
        subtitle={`${invoiceTypeLabel(inv.type)} ${inv.number} · ${inv.order.id}`}
        actions={
          <>
            {inv.file ? (
              <Button asChild variant="outline">
                <a
                  href={adminInvoicePdfHref(inv.id)}
                  target="_blank"
                  rel="noopener"
                  data-testid="invoice-download"
                >
                  Download PDF
                </a>
              </Button>
            ) : null}
            {p && a?.recordReceipt ? (
              <Button
                variant="primary"
                onClick={() => setAct("record_receipt")}
                data-testid="invoice-record-receipt"
              >
                Record Payment Receipt
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid gap-6 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4" data-testid="invoice-document">
            <h2 className="t-h3 text-ink">Invoice document</h2>
            {inv.file ? (
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-4">
                <FileText aria-hidden="true" size={32} className="text-ink-muted" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="t-body-strong break-words text-ink">{inv.file.fileName}</span>
                  <span className="t-small text-ink-muted">
                    PDF{inv.file.sizeBytes ? ` · ${formatBytes(inv.file.sizeBytes)}` : ""} ·
                    uploaded by Finance
                  </span>
                </div>
                <Button asChild variant="outline" size="sm">
                  <a
                    href={adminInvoicePdfHref(inv.id)}
                    target="_blank"
                    rel="noopener"
                    aria-label={`Open PDF of ${inv.id}`}
                  >
                    Open PDF
                  </a>
                </Button>
              </div>
            ) : (
              <p className="t-body text-ink-muted" data-testid="invoice-no-file">
                No file is attached to this invoice record.
              </p>
            )}
            <p className="t-small text-ink-muted">
              Tenzen keeps the supplier&apos;s invoice as uploaded; it does not generate invoice
              PDFs in V1.
            </p>
          </Card>
          <Card className="flex flex-col gap-3">
            <h2 className="t-h3 text-ink">History</h2>
            <HistoryList events={inv.history} label="Invoice history" />
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Card className="flex flex-col gap-4">
            <h2 className="t-h3 text-ink">Invoice</h2>
            <dl className="flex flex-col gap-3">
              <Field label="Status" testId="invoice-status">
                <InvoiceStatusCell inv={inv} />
              </Field>
              <Field label="Amount" testId="invoice-amount">
                <Amount value={inv.amount} masked={inv.masked} />
              </Field>
              <Field label="Issued">
                <DateText value={inv.issuedAt} />
                {inv.issuedBy ? (
                  <span className="t-small block text-ink-muted">
                    Recorded by {inv.issuedBy.name}
                  </span>
                ) : null}
              </Field>
              {/* UX-12: with FF_INVOICE_STATUS off (status null, B-98) there is no due date to show unless one was entered. */}
              {inv.status !== null || inv.dueAt ? (
                <Field label="Due">{inv.dueAt ? <DateText value={inv.dueAt} /> : "—"}</Field>
              ) : null}
              <Field label="Order">
                <TextLink href={`/admin/orders/${encodeURIComponent(inv.order.id)}`}>
                  {inv.order.id}
                </TextLink>
              </Field>
              <Field label="Seller">
                {inv.supplier ? `${inv.supplier.name} · ${inv.supplier.id}` : "—"}
              </Field>
              <Field label="Buyer">{inv.buyer ? `${inv.buyer.name} · ${inv.buyer.id}` : "—"}</Field>
            </dl>
          </Card>
          <Card className="flex flex-col gap-4" data-testid="invoice-payment">
            <h2 className="t-h3 text-ink">Order payment</h2>
            {p ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <PaymentStatusBadge status={p.status} />
                  <ClearanceEligibility {...p.clearance} />
                </div>
                <dl className="flex flex-col gap-3">
                  <Field label="Payment amount">
                    <Amount value={p.amount} masked={p.masked} />
                  </Field>
                  <Field label="Receipt">
                    {p.receiptRecorded && p.receivedAt ? (
                      <>
                        <DateText value={p.receivedAt} />
                        {p.receivedReference ? ` · ${p.receivedReference}` : ""}
                      </>
                    ) : (
                      "Not recorded"
                    )}
                  </Field>
                </dl>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDrawer(true)}
                  data-testid="invoice-payment-details"
                >
                  Payment details
                </Button>
              </>
            ) : (
              <p className="t-body text-ink-muted">No payment is tracked for this order yet.</p>
            )}
          </Card>
        </div>
      </div>
      {act && p ? (
        <PaymentActionDialog
          action={act}
          payment={p}
          onClose={() => setAct(null)}
          onDone={() => {
            setAct(null);
            void reload({ quiet: true });
          }}
        />
      ) : null}
      {drawer && p ? (
        <PaymentDrawer
          paymentId={p.id}
          caps={caps}
          platformFee={platformFee}
          onClose={() => setDrawer(false)}
          onChanged={() => void reload({ quiet: true })}
        />
      ) : null}
    </div>
  );
}
