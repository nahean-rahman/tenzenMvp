import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminPageAccess } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { UserDetailScreen } from "@/components/admin/users/user-detail-screen";

export const metadata: Metadata = { title: "User Detail | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** WF-060 User detail with read-only impersonation (AUSR-02..06, AUSR-10, IMP-01). Every staff role views. */
export default async function AdminUserDetailPage({ params }: { params: Promise<{ userId: string }> }) {
  const access = await adminPageAccess("admin.users.view", ["admin.staff.manage"] as const);
  if (!access.ok) return <DeniedPage resource="User Management" />;
  const { userId } = await params;
  if (!UUID.test(userId)) notFound();
  return <UserDetailScreen userId={userId} selfId={access.userId} canManageStaff={access.caps["admin.staff.manage"]} />;
}
