import type { Metadata } from "next";
import { param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { AdminInvoicesScreen } from "@/components/finance/admin/invoices-screen";
import { financePageAccess } from "../access";

export const metadata: Metadata = { title: "Invoices | Finance | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-100 Invoices (INV-01; Record Invoice INV-04 for admin.finance.clear; export STL-10 for admin.finance.export).
 * View admin.finance.view (Super Admin, Finance).
 */
export default async function AdminInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await financePageAccess();
  if (!access.ok) return <DeniedPage resource="Finance" />;
  const sp = await searchParams;
  return (
    <AdminInvoicesScreen
      caps={access.caps}
      showCurrency={access.showCurrency}
      platformFee={access.platformFee}
      initialQ={param(sp.q)}
    />
  );
}
