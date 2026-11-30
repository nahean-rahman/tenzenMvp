// Shared responses for the sitemap route handlers (ADR-007 §7). Not a route: no route.ts / page.tsx here.
import { randomUUID } from "node:crypto";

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
