// KB-10 edit / KB-11 soft-delete a canned response (FF_KB_EDITOR, D-10; Super Admin, Support).
import { cannedResponseUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteCannedResponse, updateCannedResponse } from "@/server/services/support/kb";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_KB_EDITOR",
  route(
    async ({ session, params, body, ip, userAgent }) => ({ body: await updateCannedResponse(session, uuidParam(params.responseId, "Canned response"), body, { ip, userAgent }) }),
    { auth: "staff", permission: "support.kb.manage", body: cannedResponseUpdateSchema, rateLimit: "write" },
  ),
);

export const DELETE = flagGate(
  "FF_KB_EDITOR",
  route(
    async ({ session, params, ip, userAgent }) => {
      await deleteCannedResponse(session, uuidParam(params.responseId, "Canned response"), { ip, userAgent });
      return { status: 204 };
    },
    { auth: "staff", permission: "support.kb.manage", rateLimit: "write" },
  ),
);
