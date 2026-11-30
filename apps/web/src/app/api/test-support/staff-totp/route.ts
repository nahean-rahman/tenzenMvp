// TSUP-05 (NON-PRODUCTION, T1-01): enrol TOTP for an @example.test staff user and return the secret.
import { testSupportTotpSchema } from "@tenzen/shared";
import { testSupportRoute } from "@/server/http/test-support-route";
import { enrolStaffTotp } from "@/server/services/test-support";

export const dynamic = "force-dynamic";

export const POST = testSupportRoute(async ({ body, meta }) => ({ body: await enrolStaffTotp(body.email, meta) }), {
  body: testSupportTotpSchema,
});
