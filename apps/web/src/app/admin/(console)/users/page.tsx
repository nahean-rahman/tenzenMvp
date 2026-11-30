import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { UsersScreen } from "@/components/admin/users/users-screen";

export const metadata: Metadata = { title: "User Management | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-059 User Management list (AUSR-01, 03, 04, 07, 09..13). Every staff role views (admin.users.view). */
export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess(
    "admin.users.view",
    ["admin.users.suspend", "admin.users.export", "admin.staff.manage"] as const,
    ["FF_EXTRA_EXPORTS"] as const,
  );
  if (!access.ok) return <DeniedPage resource="User Management" />;
  const sp = await searchParams;
  return (
    <UsersScreen
      selfId={access.userId}
      canSuspend={access.caps["admin.users.suspend"]}
      canManageStaff={access.caps["admin.staff.manage"]}
      canExport={access.caps["admin.users.export"] && access.flags.FF_EXTRA_EXPORTS}
      initial={{ tab: param(sp.tab), q: param(sp.q), status: param(sp.status) }}
    />
  );
}
