import type { Metadata } from "next";
import { inquiryIdSchema, rfqIdSchema, type Currency } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { QuotationNewScreen } from "@/components/supplier/quotations/quotation-composer";
import { isEnabled } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("New Quotation");
export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

/**
 * WF-047 `/supplier/quotations/new?rfq=RFQ-…` or `?inquiry=INQ-…` (SQT-02, SQT-04, SQT-05; SRFQ-02 / SINQ-02 for the
 * source and its quote lock). Server guard: `supplier.quotations.write` (Owner, Manager, Sales; Finance, Viewer and
 * Logistics see this page's denial, buyer-only and staff users the layout's). SQT-02/04/05 enforce the same key,
 * the company and RFQ_QUOTABLE (BR-VER-13) on the server. Reachable directly while FF_RELEASE_M3_QUOTING is off
 * (ADR-007 §8: the switch only hides entry points, T3-30).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.quotations.write");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="sending quotations" />;
  const sp = await searchParams;
  const rawRfq = one(sp.rfq)?.slice(0, 40) || null;
  const rawInquiry = rawRfq ? null : one(sp.inquiry)?.slice(0, 40) || null;
  // A malformed id is still looked up, so the page says "We couldn't find that RFQ" instead of a blank form.
  const rfq = rfqIdSchema.safeParse(rawRfq);
  const inquiry = inquiryIdSchema.safeParse(rawInquiry);
  const currency: Currency = r.ctx.user.currency === "BDT" ? "BDT" : "USD";
  const [freight, ordersLive] = await Promise.all([
    isEnabled("FF_QUOTATION_TEMPLATES"),
    isEnabled("FF_RELEASE_M4_ORDERS"),
  ]);
  return (
    <QuotationNewScreen
      rfqId={rfq.success ? rfq.data : rawRfq}
      inquiryId={inquiry.success ? inquiry.data : rawInquiry}
      defaultCurrency={currency}
      workspaceKey={supplierWorkspaceKey(r.ctx)}
      readOnly={!!r.ctx.impersonation}
      freight={freight}
      ordersLive={ordersLive}
    />
  );
}
