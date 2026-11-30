import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage, FeatureOff, PageHeader } from "@/components/admin/common/ui";
import { HsCodesScreen } from "@/components/admin/catalog/hs-codes-screen";

export const metadata: Metadata = { title: "HS Code Mapping | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-066 HS code mapping (HS-01..05, HS-07). D-10: proposed feature behind FF_HS_CODE_MAPPING. */
export default async function AdminHsCodesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess("admin.categories.manage", [] as const, ["FF_HS_CODE_MAPPING"] as const);
  if (!access.ok) {
    return <DeniedPage resource="HS Code Mapping" hint="Super Admins and Moderators manage HS codes." />;
  }
  if (!access.flags.FF_HS_CODE_MAPPING) {
    return (
      <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
        <PageHeader title="HS Code Mapping" />
        <FeatureOff title="HS code mapping is switched off">
          This proposed feature (D-10) is turned off by the FF_HS_CODE_MAPPING flag. Categories keep their
          default HS hint.
        </FeatureOff>
      </div>
    );
  }
  const sp = await searchParams;
  return <HsCodesScreen initialCategoryId={param(sp.categoryId)} />;
}
