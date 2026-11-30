// VCASE-10 add a compliance note (staff only; the body never reaches the supplier or the audit log).
import { noteCreateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { addComplianceNote } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addComplianceNote(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.verification.review",
    body: noteCreateSchema,
    rateLimit: "write",
    operationId: "adminAddComplianceNote",
    idempotency: "optional",
  },
);
