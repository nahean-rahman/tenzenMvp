import { notFound } from "next/navigation";
import { getEnv } from "@/env";

// Forced-error route for the WF-123 Playwright test. Exists ONLY when APP_ENV is test or development;
// everywhere else (staging, production) it is a 404.
export const dynamic = "force-dynamic";

export default function ForcedErrorPage(): never {
  const env = getEnv().APP_ENV;
  if (env !== "test" && env !== "development") notFound();
  throw new Error("Forced error for the WF-123 error page test");
}
