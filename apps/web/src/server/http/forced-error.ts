// Guard of the WF-123 forced-error route (`/__test/error`, NON-PRODUCTION). Locally (APP_ENV test or development) the
// route always throws so the 500 page can be tested. On staging it throws only for a request carrying a valid
// X-Test-Support-Secret, through the exact TSUP guard (`testSupportAllowed`: APP_ENV test or staging, never a Vercel
// production deployment, secret of 32+ characters, constant-time compare), so remote Playwright covers WF-123 too
// (ADR-012 item 2, T6-22). Everything else, and production always, is a 404.
import { getEnv } from "@/env";
import { testSupportAllowed } from "../services/test-support";

export function forcedErrorAllowed(
  headers: Headers,
  env: { APP_ENV: string; TEST_SUPPORT_SECRET?: string | undefined } = getEnv(),
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): boolean {
  if (vercelEnv === "production" || env.APP_ENV === "production") return false;
  if (env.APP_ENV === "test" || env.APP_ENV === "development") return true;
  return testSupportAllowed(headers, env, vercelEnv);
}
