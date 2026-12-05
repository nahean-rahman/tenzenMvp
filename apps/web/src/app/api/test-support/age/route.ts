// TSUP-07 (NON-PRODUCTION, T6-04, ADR-012 item 6): move a namespace's own allow-listed timestamps into the past.
import { testSupportAgeRequestSchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { ageRows } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const POST = testSupportRoute(async ({ body, meta }) => ({ body: await ageRows(body, meta) }), {
  body: testSupportAgeRequestSchema,
});
