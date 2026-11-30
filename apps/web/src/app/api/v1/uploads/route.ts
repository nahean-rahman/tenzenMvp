// UPL-01 (create upload intent) and UPL-03 (list my uploads).
import { listUploadsQuerySchema, uploadIntentSchema } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { route } from "@/server/http/route";
import { createUploadIntent, listUploads } from "@/server/services/uploads";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body }) => ({ status: 201, body: await createUploadIntent(session, body, await getFlags()) }),
  {
    auth: "user",
    body: uploadIntentSchema,
    rateLimit: "upload",
    operationId: "createUploadIntent",
    idempotency: "optional",
  },
);

export const GET = route(async ({ session, query }) => ({ body: await listUploads(session, query) }), {
  auth: "user",
  query: listUploadsQuerySchema,
  rateLimit: "read",
});
