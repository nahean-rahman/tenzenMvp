// KB-08 canned responses (published for all staff; drafts / archived for `support.kb.manage`) and KB-09 create
// (FF_KB_EDITOR, D-10).
import { cannedResponseCreateSchema, supportListCannedResponsesQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createCannedResponse, listCannedResponses } from "@/server/services/support/kb";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listCannedResponses(session, query) }), {
  auth: "staff",
  permission: "support.kb.view",
  query: supportListCannedResponsesQuerySchema,
  rateLimit: "read",
});

export const POST = flagGate(
  "FF_KB_EDITOR",
  route(async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createCannedResponse(session, body, { ip, userAgent }) }), {
    auth: "staff",
    permission: "support.kb.manage",
    body: cannedResponseCreateSchema,
    rateLimit: "write",
    operationId: "supportCreateCannedResponse",
    idempotency: "optional",
  }),
);
