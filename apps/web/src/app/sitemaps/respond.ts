// Shared responses for the sitemap route handlers (ADR-007 §7). Not a route: no route.ts / page.tsx here.
import { randomUUID } from "node:crypto";
import { getEnv } from "@/env";
import { consumePublicPageRead } from "@/server/http/page-rate-limit";
import { SITEMAP_404_CACHE_CONTROL, SITEMAP_CACHE_CONTROL } from "@/server/seo/sitemap";

export function xmlResponse(body: string, cacheControl: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": cacheControl },
  });
}

/** A failure is never cached: 503 with a reference, logged server-side. */
export function sitemapError(what: string, e: unknown): Response {
  const ref = `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;
  console.error(`[sitemap] ${what} ${ref}`, e);
  return new Response(`Sitemap temporarily unavailable (${ref})`, {
    status: 503,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "60",
    },
  });
}

/** 404 for a missing segment, cached briefly so repeated misses do not reach the database (security review M2 M-3). */
export function sitemapNotFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": SITEMAP_404_CACHE_CONTROL },
  });
}

/**
 * Security review M2 M-3, run before any sitemap read:
 * - a query string never reaches the database: 308 to the same path without it (cacheable, so `?r=<random>` cannot
 *   force cache misses on the segment itself);
 * - one `public-read` unit per request under the API's subject (the client IP; crawlers are anonymous), 429 when spent.
 * Returns the response to send instead, or null to continue.
 */
export async function sitemapPreflight(req: Request): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.search) {
    return new Response(null, {
      status: 308,
      headers: { Location: url.pathname, "Cache-Control": SITEMAP_CACHE_CONTROL },
    });
  }
  const decision = await consumePublicPageRead(req.headers, null, { appEnv: getEnv().APP_ENV });
  if (decision && !decision.allowed) {
    return new Response("Too many requests. Try again shortly.", {
      status: 429,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Retry-After": String(decision.resetSeconds),
      },
    });
  }
  return null;
}
