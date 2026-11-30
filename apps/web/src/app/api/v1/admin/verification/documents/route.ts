// VCASE-12 expiring / expired documents (BR-VER-10/11; statuses set by CRON-01).
import { verificationDocumentsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listExpiringDocuments } from "@/server/services/verification-review";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listExpiringDocuments(query) }), {
  auth: "staff",
  permission: "admin.verification.view",
  query: verificationDocumentsQuerySchema,
  rateLimit: "read",
});
