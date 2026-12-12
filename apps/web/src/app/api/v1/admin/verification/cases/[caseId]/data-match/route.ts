// VCASE-15 WF-086 Data Match: the reviewer records the value the document shows for one field and marks it Match or
// Check (B-22 / BR-VER-17, approved D-31; manual comparison only, no OCR, no registry lookup). Answers the case detail.
import { dataMatchUpdateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { updateDataMatch } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateDataMatch(session, uuidParam(params.caseId, "Verification case"), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.verification.review",
    body: dataMatchUpdateSchema,
    rateLimit: "write",
    operationId: "adminUpdateVerificationDataMatch",
  },
);
