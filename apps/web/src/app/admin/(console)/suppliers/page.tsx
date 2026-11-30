import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { SuppliersScreen } from "@/components/admin/suppliers/suppliers-screen";

export const metadata: Metadata = { title: "Supplier Management | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-061 Supplier management list (ASUP-01..04, ASUP-09). Every staff role views (admin.suppliers.view, B-27). */
export default async function AdminSuppliersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess(
    "admin.suppliers.view",
    ["admin.users.export", "admin.verification.view"] as const,
    ["FF_EXTRA_EXPORTS"] as const,
  );
  if (!access.ok) return <DeniedPage resource="Supplier Management" />;
  const sp = await searchParams;
  return (
    <SuppliersScreen
      canExport={access.caps["admin.users.export"] && access.flags.FF_EXTRA_EXPORTS}
      canOpenCase={access.caps["admin.verification.view"]}
      initialQ={param(sp.q)}
    />
  );
}
