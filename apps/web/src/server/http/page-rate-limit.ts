// Security review M2 M-2: the server-rendered public catalog pages (`/`, `/search`, `/c/…`, `/p/…`, `/s/…`,
// `/suppliers`, collections, hub) call the catalog services in-process (ADR-007 §1), so they bypass the /api/v1 rate
// limiter. Each such page request now consumes one `public-read` unit under exactly the subject the API uses
// (`u:<user id>` when signed in, the impersonating staff member during "view as", else `ip:<client ip>`), so a client
// shares one 120-per-minute budget between the HTML pages and /api/v1/catalog/*. A refused request renders the page's
// existing error state (the loaders catch `PageRateLimitedError`).
//
// Local runs only: `next start` / `next dev` see loopback clients, and every unisolated browser test would share one
// budget. With APP_ENV development or test (refused on Vercel deployments, env.ts) a loopback client is not counted;
// tests that exercise the limit send their own X-Forwarded-For, which the local server honours.
import { headers } from "next/headers";
import { cache } from "react";
import { getEnv } from "@/env";
import { getCurrentUser } from "../guards";
import type { SessionContext } from "../session";
import { consumeRate, type RateDecision } from "./rate-limit";

export class PageRateLimitedError extends Error {
  readonly ref = "RATE-LIMITED";
  constructor(readonly retryAfterSeconds: number) {
    super("Too many requests. Try again shortly.");
    this.name = "PageRateLimitedError";
  }
}

/** The client IP the /api/v1 limiter keys on (`clientIp` in route.ts: left-most X-Forwarded-For, else X-Real-IP). */
export function clientIpFromHeaders(h: Pick<Headers, "get">): string | null {
  const fwd = h.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim() || null;
  return h.get("x-real-ip");
}

/** The /api/v1 limiter's subject for this caller (route.ts): the user (or impersonating staff member), else the IP. */
export function rateSubject(session: Pick<SessionContext, "user" | "impersonation"> | null, ip: string | null): string {
  const user = session?.impersonation?.staff.user.id ?? session?.user.id;
  return user ? `u:${user}` : `ip:${ip ?? "unknown"}`;
}

const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost)$/i;

/** Local development and test servers do not count loopback clients (see the header comment). */
export function exemptLocalClient(appEnv: string, ip: string | null): boolean {
  return (appEnv === "development" || appEnv === "test") && (ip === null || LOOPBACK.test(ip));
}

/**
 * Consumes one `public-read` unit for a page request (pure core, injectable for tests). Returns the decision, or
 * null when the caller is exempt.
 */
export async function consumePublicPageRead(
  h: Pick<Headers, "get">,
  session: Pick<SessionContext, "user" | "impersonation"> | null,
  opts: { appEnv: string; consume?: typeof consumeRate },
): Promise<RateDecision | null> {
  const ip = clientIpFromHeaders(h);
  if (exemptLocalClient(opts.appEnv, ip)) return null;
  return (opts.consume ?? consumeRate)("public-read", rateSubject(session, ip));
}

/** Once per request, however many loaders ask (React `cache`). */
const pageReadDecision = cache(async (): Promise<RateDecision | null> => {
  const [h, session] = await Promise.all([headers(), getCurrentUser()]);
  return consumePublicPageRead(h, session, { appEnv: getEnv().APP_ENV });
});

/** Throws `PageRateLimitedError` when this request is over the caller's `public-read` budget. */
export async function assertPublicPageRead(): Promise<void> {
  const d = await pageReadDecision();
  if (d && !d.allowed) throw new PageRateLimitedError(d.resetSeconds);
}

/** Error reference for a loader's catch block: no log line for a refused (rate-limited) request. */
export function loaderErrorRef(scope: string, e: unknown, makeRef: () => string): string {
  if (e instanceof PageRateLimitedError) return e.ref;
  const ref = makeRef();
  console.error(`[${scope}] ${ref}`, e);
  return ref;
}
