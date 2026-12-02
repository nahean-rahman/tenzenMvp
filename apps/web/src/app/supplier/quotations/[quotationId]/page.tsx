import type { Metadata } from "next";
import { can, quotationIdSchema } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { QuotationDetailScreen } from "@/components/supplier/quotations/quotation-composer";
import { isEnabled } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

/** A11Y-10 (M3 accessibility review): the record id in the tab title, e.g. "QT-1040 · Quotation". */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ quotationId: string }>;
}): Promise<Metadata> {
  const { quotationId } = await params;
  const id = decodeURIComponent(quotationId);
  return privateMetadata(
    quotationIdSchema.safeParse(id).success ? `${id} · Quotation` : "Quotation",
  );
}
export const dynamic = "force-dynamic";

/**
 * WF-047 / WF-048 `/supplier/quotations/:id` (SQT-03; SQT-04/05/08 on a draft, SQT-07 on Revision Requested, SQT-06
 * on Submitted / Revised). Server guard: `supplier.quotations.view` (Owner, Manager, Sales, Finance, Viewer;
 * Logistics sees this page's denial). Editing and every action need `supplier.quotations.write` and the server's
 * `actions`; view-as sessions are read-only. The API checks the key and the company (another company's quotation is
 * 404). Reachable directly while FF_RELEASE_M3_QUOTING is off (ADR-007 §8).
 */
export default async function Page({ params }: { params: Promise<{ quotationId: string }> }) {
  const r = await guardSupplierPage("supplier.quotations.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="quotations" />;
  const { quotationId } = await params;
  const [freight, ordersLive] = await Promise.all([
    isEnabled("FF_QUOTATION_TEMPLATES"),
    isEnabled("FF_RELEASE_M4_ORDERS"),
  ]);
  return (
    <QuotationDetailScreen
      quotationId={decodeURIComponent(quotationId).slice(0, 40)}
      canWrite={can(r.ctx.principal, "supplier.quotations.write")}
      workspaceKey={supplierWorkspaceKey(r.ctx)}
      readOnly={!!r.ctx.impersonation}
      freight={freight}
      ordersLive={ordersLive}
    />
  );
}
