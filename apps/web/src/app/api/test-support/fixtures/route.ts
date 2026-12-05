// TSUP-03 (NON-PRODUCTION, T1-01; M6 trade kinds T6-04): create a named fixture set in a namespace (fictional records, @example.test users).
import { testSupportFixtureSchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { createFixture } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const POST = testSupportRoute(async ({ body, meta }) => ({ status: 201, body: await createFixture(body, meta) }), {
  body: testSupportFixtureSchema,
});
