import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can, disputeIdSchema, orderIdSchema } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { PartyDisputeScreen } from "@/components/disputes/party-screen";
import { getFlags } from "@/server/flags";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderId: string }>;
}): Promise<Metadata> {
  const { orderId } = await params;
  return {
    title: orderIdSchema.safeParse(orderId).success
      ? `${orderId} · Dispute | Tenzen.shop`
      : "Dispute | Tenzen.shop",
  };
}
export const dynamic = "force-dynamic";

/**
 * WF-105 buyer dispute intake and case view (DSP-01, 03, 05, 07; DSP-09 behind FF_DISPUTE_APPEAL; CTO D7: one route,
 * `?case=DSP-…` shows the case). Server guard `buyer.disputes.manage` (Owner, Manager; viewers get the permission-denied
 * state, BR-DSP-03). Another company's order or dispute is 404 from the API. View-as sessions are read-only.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.disputes.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="disputes" />;
  const [{ orderId }, sp] = await Promise.all([params, searchParams]);
  if (!orderIdSchema.safeParse(orderId).success) notFound();
  const raw = Array.isArray(sp.case) ? sp.case[0] : sp.case;
  const caseId = raw && disputeIdSchema.safeParse(raw).success ? raw : null;
  const flags = await getFlags();
  return (
    <PartyDisputeScreen
      key={caseId ?? "intake"}
      side="buyer"
      orderId={orderId}
      caseId={caseId}
      canOpen={can(r.ctx.principal, "buyer.disputes.manage")}
      readOnly={!!r.ctx.impersonation}
      workspaceKey={buyerWorkspaceKey(r.ctx)}
      windowExtended={flags.FF_DISPUTE_WINDOW_EXTENDED}
    />
  );
}
