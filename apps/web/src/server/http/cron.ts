// /api/cron/* wrapper (API_REFERENCE "Cron"; OpenAPI security cronSecret). Vercel Cron calls GET with
// `Authorization: Bearer $CRON_SECRET`; a missing or wrong secret is 401 (constant-time comparison, no detail).
// The `now` query parameter injects the job clock only when APP_ENV is development or test; elsewhere it is ignored
// and the job runs at now() (server/clock.ts). There is no user context: jobs write audit rows as the system actor.
import { createHash, timingSafeEqual } from "node:crypto";
import { cronQuerySchema } from "@tenzen/shared";
import { getEnv, type Env } from "@/env";
import { now } from "../clock";
import { toApiError, unauthenticated, validationFailed, zodIssues } from "./errors";
import { jsonError, jsonResponse, requestIdFrom } from "./route";

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

export function cronSecretMatches(header: string | null): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? "");
  if (!m) return false;
  return timingSafeEqual(digest(m[1]!), digest(getEnv().CRON_SECRET));
}

/** The clock for this run: `now` from the query in development/test, the server clock otherwise. */
export function cronClock(url: URL, env: Pick<Env, "APP_ENV"> = getEnv()): Date {
  const parsed = cronQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) throw validationFailed(zodIssues(parsed.error));
  const local = env.APP_ENV === "development" || env.APP_ENV === "test";
  return local && parsed.data.now ? new Date(parsed.data.now) : now();
}

export function cronRoute(job: (at: Date) => Promise<unknown>) {
  return async (req: Request): Promise<Response> => {
    const requestId = requestIdFrom(req);
    try {
      if (!cronSecretMatches(req.headers.get("authorization"))) throw unauthenticated("invalid_cron_secret", "Invalid cron credentials.");
      const at = cronClock(new URL(req.url));
      return jsonResponse(await job(at), 200, requestId);
    } catch (err) {
      const e = toApiError(err);
      if (e.code === "INTERNAL_ERROR") console.error(`[${requestId}] cron`, err);
      return jsonError(e, requestId);
    }
  };
}
