// SINQ-11 PATCH / SINQ-12 DELETE /api/v1/supplier/saved-replies/{savedReplyId} (BR-INQ-17 proposed, B-73): only while
// FF_SAVED_REPLIES is on (off → 404, flagGate); `supplier.inquiries.write`; another company's reply → 404; PATCH uses
// ADR-005 `version` (409 `stale_version`); audit `saved_reply.updated|deleted`; suspended company 403; impersonation 403.
import { savedReplyUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { deleteSavedReply, updateSavedReply } from "@/server/services/saved-replies";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_SAVED_REPLIES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await updateSavedReply(session, params.savedReplyId, body, { ip, userAgent }),
    }),
    { auth: "user", permission: "supplier.inquiries.write", body: savedReplyUpdateSchema, rateLimit: "write" },
  ),
);

export const DELETE = flagGate(
  "FF_SAVED_REPLIES",
  route(
    async ({ session, params, ip, userAgent }) => {
      await deleteSavedReply(session, params.savedReplyId, { ip, userAgent });
      return { status: 204 };
    },
    { auth: "user", permission: "supplier.inquiries.write", rateLimit: "write" },
  ),
);
