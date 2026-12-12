import type { Metadata } from "next";
import { SupplierFinanceDenied } from "@/components/finance/ui";
import { SupplierFinanceScreen } from "@/components/finance/supplier/finance-screen";
import { privateMetadata } from "@/server/seo/metadata";
import { supplierFinanceAccess } from "./guard";

export const metadata: Metadata = privateMetadata("Finance & Settlements");
export const dynamic = "force-dynamic";

/** WF-053 Finance & Settlements (SFIN-01…03, SFIN-05; 05 §12). Key supplier.finance.view (BR-FIN-20). */
export default async function SupplierFinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await supplierFinanceAccess();
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierFinanceDenied />;
  const sp = await searchParams;
  const status = typeof sp.status === "string" && sp.status.length <= 40 ? sp.status : undefined;
  return (
    <SupplierFinanceScreen
      key={status ?? ""}
      canExport={r.canExport}
      platformFee={r.platformFee}
      ledger={r.ledger}
      initialStatus={status}
    />
  );
}
