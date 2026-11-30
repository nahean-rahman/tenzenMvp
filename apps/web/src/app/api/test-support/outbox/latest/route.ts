// TSUP-01 (NON-PRODUCTION, T1-01): newest outbox email for an @example.test address. 404 unless APP_ENV is test or
// staging and X-Test-Support-Secret matches TEST_SUPPORT_SECRET.
import { testSupportEmailQuerySchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { latestEmail } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const GET = testSupportRoute(async ({ query, meta }) => ({ body: await latestEmail(query, meta) }), {
  query: testSupportEmailQuerySchema,
});
