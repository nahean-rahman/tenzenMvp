// UPL-02: confirm an upload; the server re-checks stored size and sniffed type, then hashes it.
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { completeUpload } from "@/server/services/uploads";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await completeUpload(session, uuidParam(params.uploadId, "Upload"), { ip, userAgent }),
  }),
  { auth: "user", rateLimit: "write" },
);
