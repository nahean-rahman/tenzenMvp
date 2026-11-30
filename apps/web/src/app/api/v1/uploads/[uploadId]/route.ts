// UPL-04 (upload metadata) and UPL-06 (delete an unattached upload).
import { route } from "@/server/http/route";
import { deleteUpload, findOwnedUpload, uploadDto } from "@/server/services/uploads";
import { uuidParam } from "@/server/http/params";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: uploadDto(await findOwnedUpload(session, uuidParam(params.uploadId, "Upload"))) }),
  { auth: "user", rateLimit: "read" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteUpload(session, uuidParam(params.uploadId, "Upload"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", rateLimit: "write" },
);
