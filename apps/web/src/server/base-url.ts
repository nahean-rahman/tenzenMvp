// Public origins of this deployment (CTO update, D-26): APP_BASE_URL when set; else the Vercel branch URL and
// deployment URL (both trusted); else localhost:3000/3100 in development and test.
import { getEnv } from "@/env";

export function trustedAppOrigins(): string[] {
  const env = getEnv();
  const out: string[] = [];
  if (env.APP_BASE_URL) out.push(new URL(env.APP_BASE_URL).origin);
  for (const host of [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL]) {
    if (host) out.push(`https://${host.replace(/^https?:\/\//, "").replace(/\/$/, "")}`);
  }
  out.push(...env.EXTRA_TRUSTED_ORIGINS);
  if (env.APP_ENV === "development" || env.APP_ENV === "test") {
    out.push("http://localhost:3000", "http://localhost:3100", "http://127.0.0.1:3000", "http://127.0.0.1:3100");
  }
  return [...new Set(out)];
}

/** The canonical base URL used in emails and Better Auth callbacks. */
export function primaryBaseUrl(): string {
  return trustedAppOrigins()[0] ?? "http://localhost:3000";
}
