// TSUP-04 (NON-PRODUCTION, T1-01): delete every record of a fixture namespace (audit rows are kept).
import { testSupportResetSchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { resetNamespace } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const POST = testSupportRoute(async ({ body, meta }) => ({ body: await resetNamespace(body.namespace, meta) }), {
  body: testSupportResetSchema,
});
