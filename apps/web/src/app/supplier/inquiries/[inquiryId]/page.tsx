import type { Metadata } from "next";
import { can, inquiryIdSchema } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { InquiryThreadScreen } from "@/components/supplier/inquiries/inquiry-screens";
import { assigneeFilter, inquiryTab, searchText } from "@/components/supplier/inquiries/labels";
import { isEnabled } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";
import { inquiryTeamMembers } from "../team-members";

/** A11Y-03 / A11Y-10: the record id in the tab title ("INQ-3303 · Inquiry"); the screen adds the subject once loaded. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ inquiryId: string }>;
}): Promise<Metadata> {
  const { inquiryId } = await params;
  const id = decodeURIComponent(inquiryId);
  return privateMetadata(inquiryIdSchema.safeParse(id).success ? `${id} · Inquiry` : "Inquiry");
}
export const dynamic = "force-dynamic";

/**
 * WF-045 `/supplier/inquiries/:id`, served by the `INQ-…` public id (SINQ-02..07). Server guard:
 * `supplier.inquiries.view` (Owner, Manager, Sales, Logistics, Viewer; Finance sees this page's denial). Reply,
 * internal note, assign and close need `supplier.inquiries.write` and the server's `actions`; Send Quotation needs
 * `supplier.quotations.write` (server `actions.sendQuotation`); view-as sessions are read-only. The API checks the key
 * and the company: another company's inquiry is 404. Reachable directly while FF_RELEASE_M3_QUOTING is off (ADR-007
 * §8).
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ inquiryId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.inquiries.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="inquiries" />;
  const [{ inquiryId }, sp] = await Promise.all([params, searchParams]);
  const [members, ordersLive] = await Promise.all([
    inquiryTeamMembers(r.ctx),
    isEnabled("FF_RELEASE_M4_ORDERS"),
  ]);
  return (
    <InquiryThreadScreen
      inquiryId={decodeURIComponent(inquiryId).slice(0, 40)}
      view={{
        tab: inquiryTab(sp.tab),
        q: searchText(sp.q),
        assignee: assigneeFilter(sp.assignee),
      }}
      members={members}
      meId={r.ctx.user.id}
      readOnly={!!r.ctx.impersonation}
      canWrite={can(r.ctx.principal, "supplier.inquiries.write")}
      canViewQuotations={can(r.ctx.principal, "supplier.quotations.view")}
      workspaceKey={supplierWorkspaceKey(r.ctx)}
      ordersLive={ordersLive}
    />
  );
}
