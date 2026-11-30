import type { Metadata } from "next";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { CategoriesScreen } from "@/components/admin/catalog/categories-screen";

export const metadata: Metadata = { title: "Category & Taxonomy | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-065 Category taxonomy editor (ACAT-01..08). Super Admin and Moderator (admin.categories.manage). */
export default async function AdminCategoriesPage() {
  const access = await adminPageAccess("admin.categories.manage", [] as const, [
    "FF_CATEGORY_DELETE",
    "FF_HS_CODE_MAPPING",
  ] as const);
  if (!access.ok) {
    return <DeniedPage resource="Category & Taxonomy" hint="Super Admins and Moderators manage categories." />;
  }
  return (
    <CategoriesScreen deleteOn={access.flags.FF_CATEGORY_DELETE} hsOn={access.flags.FF_HS_CODE_MAPPING} />
  );
}
