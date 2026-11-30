// VER-02 attach an uploaded file as a verification document (PDF ≤ 20 MB via UPL-01 purpose verification_document).
import { verificationDocumentCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addVerificationDocument } from "@/server/services/verification";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await addVerificationDocument(session, body, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "supplier.verification.documents.write",
    body: verificationDocumentCreateSchema,
    rateLimit: "write",
    operationId: "addVerificationDocument",
    idempotency: "optional",
  },
);
