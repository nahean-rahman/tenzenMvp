"use client";
// `/supplier/finance/invoices` (INV-07, INV-08; WF-053 invoices, 05 §12): invoice records of the supplier's orders with
// the uploaded PDF.
import { PortalInvoiceList } from "../portal-invoices";
import { SupplierFinanceNav } from "./parts";

export function SupplierInvoicesScreen() {
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="supplier-invoices-screen"
    >
      <div className="min-w-0">
        <h1 className="t-h1 text-ink">Invoices</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Proforma and commercial invoices Tenzen Finance recorded for your orders.
        </p>
      </div>
      <SupplierFinanceNav current="invoices" />
      <PortalInvoiceList portal="supplier" next="/supplier/finance/invoices" />
    </div>
  );
}
