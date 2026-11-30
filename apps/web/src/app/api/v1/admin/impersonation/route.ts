// IMP-01..03: read-only "View as user" (Super Admin and Support, admin.users.impersonate). These are the only routes
// that run as the impersonating staff member during the overlay (`impersonationControl`); IMP-03 is the one write the
// overlay allows (BR-IMP-02).
import { impersonationStartSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { currentImpersonation, endImpersonation, startImpersonation } from "@/server/services/impersonation";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await startImpersonation(session, body, { ip, userAgent }) }),
  { auth: "staff", permission: "admin.users.impersonate", body: impersonationStartSchema, rateLimit: "write", impersonationControl: true },
);

export const GET = route(async ({ session }) => ({ body: await currentImpersonation(session) }), {
  auth: "staff",
  permission: "admin.users.impersonate",
  rateLimit: "read",
  impersonationControl: true,
});

export const DELETE = route(
  async ({ session, ip, userAgent }) => {
    await endImpersonation(session, { ip, userAgent });
    return { status: 204 };
  },
  { auth: "staff", permission: "admin.users.impersonate", rateLimit: "write", impersonationControl: true },
);
