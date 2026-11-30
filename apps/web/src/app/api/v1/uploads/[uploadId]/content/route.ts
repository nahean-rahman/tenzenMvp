// UPL-05: authorized download. 302 to a short-lived URL after the ownership check; private access is audited.
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { uploadContentLocation } from "@/server/services/uploads";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, ip, userAgent }) => {
    const location = await uploadContentLocation(session, uuidParam(params.uploadId, "Upload"), { ip, userAgent });
    return new Response(null, {
      status: 302,
      headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  },
  { auth: "user", rateLimit: "read" },
);
