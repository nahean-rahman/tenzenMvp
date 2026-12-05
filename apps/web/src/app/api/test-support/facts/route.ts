// TSUP-08 (NON-PRODUCTION, T6-04, ADR-012 item 7): stored facts of a namespace-owned order no product API exposes.
import { testSupportFactsQuerySchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { readFacts } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const GET = testSupportRoute(async ({ query, meta }) => ({ body: await readFacts(query, meta) }), {
  query: testSupportFactsQuerySchema,
});
