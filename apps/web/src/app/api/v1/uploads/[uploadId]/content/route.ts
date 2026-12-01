// UPL-05: authorized download. 302 to a short-lived URL after the ownership / attached-entity check (ADR-009); private
// access is audited. ADR-009 item 5: `private, no-store`, no referrer, no ETag; every failed check is 404.
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { uploadContentLocation } from "@/server/services/uploads";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, ip, userAgent }) => {
    const location = await uploadContentLocation(session, uuidParam(params.uploadId, "Upload"), { ip, userAgent });
    return new Response(null, {
      status: 302,
      headers: { Location: location, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
    });
  },
  { auth: "user", rateLimit: "read" },
);
