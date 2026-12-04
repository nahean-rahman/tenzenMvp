import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can, disputeIdSchema, orderIdSchema } from "@tenzen/shared";
import { PartyDisputeScreen } from "@/components/disputes/party-screen";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { getFlags } from "@/server/flags";
import { privateMetadata } from "@/server/seo/metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const { orderId } = await params;
  const id = decodeURIComponent(orderId);
  return privateMetadata(orderIdSchema.safeParse(id).success ? `${id} · Dispute` : "Dispute");
}
export const dynamic = "force-dynamic";

/**
 * WF-105 supplier dispute intake and case view (DSP-02, 04, 06, 08; DSP-10 behind FF_DISPUTE_APPEAL; CTO D7: one
 * route, `?case=DSP-…` shows the case). Server guard `supplier.disputes.view` (Owner, Manager, Sales, Logistics,
 * Finance view); the intake form needs `supplier.disputes.open` (Owner, Manager, BR-DSP-03; scope §3: Sales and
 * Logistics respond only); reply / evidence follow the API's `actions` (`supplier.disputes.respond`). View-as sessions
 * are read-only.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardSupplierPage("supplier.disputes.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="disputes" />;
  const [{ orderId }, sp] = await Promise.all([params, searchParams]);
  const id = decodeURIComponent(orderId);
  if (!orderIdSchema.safeParse(id).success) notFound();
  const raw = Array.isArray(sp.case) ? sp.case[0] : sp.case;
  const caseId = raw && disputeIdSchema.safeParse(raw).success ? raw : null;
  const flags = await getFlags();
  return (
    <PartyDisputeScreen
      key={caseId ?? "intake"}
      side="supplier"
      orderId={id}
      caseId={caseId}
      canOpen={can(r.ctx.principal, "supplier.disputes.open")}
      readOnly={!!r.ctx.impersonation}
      workspaceKey={supplierWorkspaceKey(r.ctx)}
      windowExtended={flags.FF_DISPUTE_WINDOW_EXTENDED}
    />
  );
}
