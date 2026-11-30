// AUSR-07: CSV export of the filtered users, Super Admin only (admin.users.export), max 50,000 rows, audited.
import { adminUsersExportQuerySchema } from "@tenzen/shared";
import { now } from "@/server/clock";
import { route } from "@/server/http/route";
import { exportUsers } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query, ip, userAgent }) => {
    const { csv } = await exportUsers(session, query, { ip, userAgent });
    const stamp = now().toISOString().slice(0, 10);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="tenzen-users-${stamp}.csv"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
  { auth: "staff", permission: "admin.users.export", query: adminUsersExportQuerySchema, rateLimit: "export" },
);
