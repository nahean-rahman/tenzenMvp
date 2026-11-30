import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { ModerationQueueScreen } from "@/components/admin/moderation/queue-screen";

export const metadata: Metadata = { title: "Product Moderation | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-063 Product moderation queue (MOD-01, MOD-08). View: admin.moderation.view; decide: Super Admin, Moderator. */
export default async function AdminModerationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess(
    "admin.moderation.view",
    ["admin.moderation.decide"] as const,
    ["FF_MODERATION_PRIORITY", "FF_MODERATION_APPEALS"] as const,
  );
  if (!access.ok) return <DeniedPage resource="Product Moderation" />;
  const sp = await searchParams;
  return (
    <ModerationQueueScreen
      canDecide={access.caps["admin.moderation.decide"]}
      priorityOn={access.flags.FF_MODERATION_PRIORITY}
      appealsOn={access.flags.FF_MODERATION_APPEALS}
      initialTab={param(sp.tab)}
    />
  );
}
