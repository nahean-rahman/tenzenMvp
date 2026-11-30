// TSUP-02 (NON-PRODUCTION, T1-01): latest 6-digit email code for an @example.test address. Same guard as TSUP-01.
import { testSupportOtpQuerySchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { latestOtp } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const GET = testSupportRoute(async ({ query, meta }) => ({ body: await latestOtp(query, meta) }), {
  query: testSupportOtpQuerySchema,
});
