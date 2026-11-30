// VCASE-05 approve / reject (reason code, BR-VER-05) / request info on one document of the case's supplier.
import { documentDecisionSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { decideVerificationDocument } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await decideVerificationDocument(
      session,
      uuidParam(params.caseId, "Verification case"),
      uuidParam(params.documentId, "Document"),
      body,
      { ip, userAgent },
    ),
  }),
  { auth: "staff", permission: "admin.verification.review", body: documentDecisionSchema, rateLimit: "write" },
);
