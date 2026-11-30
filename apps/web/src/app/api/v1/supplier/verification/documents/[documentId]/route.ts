// VER-03 replace / resubmit a document (back to Pending review), VER-04 remove a not-yet-reviewed document.
import { verificationDocumentReplaceSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteVerificationDocument, replaceVerificationDocument } from "@/server/services/verification";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await replaceVerificationDocument(session, uuidParam(params.documentId, "Document"), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.verification.documents.write",
    body: verificationDocumentReplaceSchema,
    rateLimit: "write",
    operationId: "replaceVerificationDocument",
    idempotency: "optional",
  },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteVerificationDocument(session, uuidParam(params.documentId, "Document"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "supplier.verification.documents.write", rateLimit: "write" },
);
