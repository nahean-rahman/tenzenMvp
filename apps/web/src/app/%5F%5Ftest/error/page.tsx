import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { forcedErrorAllowed } from "@/server/http/forced-error";

// Forced-error route for the WF-123 Playwright test. Always throws locally (APP_ENV test or development); on staging
// only for a request with a valid X-Test-Support-Secret (the TSUP guard, ADR-012 item 2); a 404 everywhere else and
// always in production.
export const dynamic = "force-dynamic";

export default async function ForcedErrorPage(): Promise<never> {
  if (!forcedErrorAllowed(await headers())) notFound();
  throw new Error("Forced error for the WF-123 error page test");
}
