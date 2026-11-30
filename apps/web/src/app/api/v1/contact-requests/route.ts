// CONT-01: Contact Us form (proposed BR-ADM-06, B-35, CTO decision D4). Served only while FF_CONTACT_FORM_TICKETS is on;
// otherwise 404 for everyone. Public; a signed-in buyer or supplier becomes the ticket requester. Rate class `contact`.
import { contactRequestCreateSchema } from "@tenzen/shared";
import { forbidden } from "@/server/http/errors";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createContactRequest } from "@/server/services/tickets";
import { resolveSession } from "@/server/session";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_CONTACT_FORM_TICKETS",
  route(
    async ({ req, body, ip, userAgent }) => {
      const { ctx } = await resolveSession(req.headers);
      if (ctx?.impersonation) throw forbidden("impersonation_read_only", "You are viewing as another user. This session is read-only.");
      return { status: 202, body: await createContactRequest(ctx, body, ip, { ip, userAgent }) };
    },
    { auth: "public", body: contactRequestCreateSchema, rateLimit: "contact" },
  ),
);
