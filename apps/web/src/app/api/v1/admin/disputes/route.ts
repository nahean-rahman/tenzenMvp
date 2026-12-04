// ADSP-01 admin dispute list / board (WF-072 / WF-106; `?view=board` is a UI layout of the same data, D-13).
import { adminListDisputesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminDisputes } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, query }) => ({ body: await listAdminDisputes(session, query) }),
  { auth: "staff", permission: "admin.disputes.view", query: adminListDisputesQuerySchema, rateLimit: "read" },
);
