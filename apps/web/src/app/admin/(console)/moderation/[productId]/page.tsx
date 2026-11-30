import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { ModerationDetailScreen } from "@/components/admin/moderation/detail-screen";

export const metadata: Metadata = { title: "Moderation Review | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-064 Product moderation detail + action panel (MOD-02..05, MOD-09, FLAG-06). */
export default async function AdminModerationDetailPage({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  const access = await adminPageAccess(
    "admin.moderation.view",
    ["admin.moderation.decide", "admin.settings.verification"] as const,
    ["FF_MODERATION_APPEALS"] as const,
  );
  if (!access.ok) return <DeniedPage resource="Product Moderation" />;
  const { productId } = await params;
  if (!/^PRD-\d{1,12}$/.test(productId)) notFound();
  return (
    <ModerationDetailScreen
      productId={productId}
      canDecide={access.caps["admin.moderation.decide"]}
      canViewRules={access.caps["admin.settings.verification"]}
      appealsOn={access.flags.FF_MODERATION_APPEALS}
    />
  );
}
