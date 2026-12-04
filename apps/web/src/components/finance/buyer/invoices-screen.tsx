"use client";
// WF-028 Invoices & Payment Receipts `/buyer/invoices` (INV-05, INV-06; F-FIN-01). Supplier invoices for the buyer
// company's orders with the uploaded PDF. Scope §1: the invoice status (Unpaid / Paid / Partially Paid) is B-98
// (FF_INVOICE_STATUS off: the order's payment status shows instead); the payment receipts panel is B-19
// (FF_PAYMENT_RECEIPTS off: hidden). With the flag on, the panel lists the receipts (INV-09). Uploading a receipt
// (INV-10) needs an upload purpose the platform does not have yet, so it is not offered here (reported to the CTO).
import { DateText, EmptyState, LoadingRegion, RecordId, SkeletonTable } from "@tenzen/ui";
import { useResource } from "@/components/admin/common/ui";
import { listBuyerReceipts } from "../api";
import { PortalInvoiceList } from "../portal-invoices";
import { Amount, BUYER_FINANCE_RESTRICTED, PortalLoadFailure } from "../ui";

export function BuyerInvoicesScreen({ receipts }: { receipts: boolean }) {
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="buyer-invoices-screen"
    >
      <div className="min-w-0">
        <h1 className="t-h1 text-ink">{receipts ? "Invoices & Payment Receipts" : "Invoices"}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Supplier invoices for your orders. You pay suppliers directly; Tenzen keeps the records.
        </p>
      </div>
      <PortalInvoiceList portal="buyer" next="/buyer/invoices" />
      {receipts ? <ReceiptsPanel /> : null}
    </div>
  );
}

function ReceiptsPanel() {
  const { res, reload } = useResource(() => listBuyerReceipts({ limit: 20 }), []);
  return (
    <section
      aria-labelledby="receipts-heading"
      className="flex flex-col gap-3"
      data-testid="buyer-receipts"
    >
      <h2 id="receipts-heading" className="t-h2 text-ink">
        Payment receipts
      </h2>
      {res.state === "loading" ? (
        <LoadingRegion label="Loading payment receipts">
          <SkeletonTable rows={3} columns={3} />
        </LoadingRegion>
      ) : res.state === "error" ? (
        <PortalLoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="payment receipts"
          next="/buyer/invoices"
          restricted={BUYER_FINANCE_RESTRICTED}
        />
      ) : res.data.items.length === 0 ? (
        <EmptyState
          title="No payment receipts yet"
          description="Receipts recorded for your orders appear here."
        />
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
          {res.data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
              <span className="flex flex-col">
                <RecordId id={r.number} />
                <span className="t-small text-ink-muted">
                  <DateText value={r.issuedAt} />
                </span>
              </span>
              <Amount value={r.amount} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
