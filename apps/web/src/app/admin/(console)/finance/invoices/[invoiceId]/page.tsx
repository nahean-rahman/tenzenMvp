import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeniedPage } from "@/components/admin/common/ui";
import { InvoiceDetailScreen } from "@/components/finance/admin/invoice-detail";
import { financePageAccess } from "../../access";

export const dynamic = "force-dynamic";

const ID = /^INV-\d{1,12}$/;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}): Promise<Metadata> {
  const { invoiceId } = await params;
  const id = ID.test(invoiceId) ? invoiceId : "Invoice";
  return { title: `${id} | Invoices | Admin Console | Tenzen.shop` };
}

/**
 * WF-101 Invoice detail (INV-02, INV-03 uploaded PDF, PAY-03 Record Payment Receipt for admin.finance.clear).
 * View admin.finance.view.
 */
export default async function AdminInvoicePage({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const access = await financePageAccess();
  if (!access.ok) return <DeniedPage resource="Finance" />;
  const { invoiceId } = await params;
  if (!ID.test(invoiceId)) notFound();
  return (
    <InvoiceDetailScreen
      invoiceId={invoiceId}
      caps={access.caps}
      platformFee={access.platformFee}
    />
  );
}
