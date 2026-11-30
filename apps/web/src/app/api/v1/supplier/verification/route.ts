// VER-01 verification center: case, BR-VER-03 checklist, documents, timeline (WF-034, WF-087).
import { route } from "@/server/http/route";
import { getSupplierVerification } from "@/server/services/verification";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getSupplierVerification(session) }), {
  auth: "user",
  permission: "supplier.verification.view",
  rateLimit: "read",
});
